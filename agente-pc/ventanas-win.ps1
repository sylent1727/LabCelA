# LabCel IA: lee (solo lectura) las ventanas abiertas y los botones/campos de una ventana con la accesibilidad de
# Windows (UI Automation). No da clics, no escribe y no toma capturas: eso lo hace el agente con su componente nativo.
# Recibe una orden JSON por línea en la entrada y contesta una línea JSON.
# Nunca lee lo escrito en campos: solo nombre, tipo y posición de cada elemento.
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = $utf8
[Console]::InputEncoding = $utf8
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$A = [System.Windows.Automation.AutomationElement]

function Ventanas($excluir) {
  $todas = $A::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
  $lista = New-Object System.Collections.ArrayList
  foreach ($v in $todas) {
    try {
      $c = $v.Current
      $r = $c.BoundingRectangle
      if (-not $c.Name -or $c.IsOffscreen -or $r.Width -lt 80 -or $r.Height -lt 60) { continue }
      if ($excluir -contains $c.ProcessId) { continue }
      [void]$lista.Add($v)
    } catch {}
  }
  return $lista
}

function Elegir($filtro, $activa, $excluir) {
  $lista = Ventanas $excluir
  if ($filtro) {
    $f = ([string]$filtro).ToLower()
    $textos = @()
    foreach ($v in $lista) {
      $app = ''
      try { $app = (Get-Process -Id $v.Current.ProcessId).ProcessName } catch {}
      $t = ($v.Current.Name + ' ' + $app).ToLower()
      if ($t.Contains($f)) { return $v }
      $textos += ,@($v, $t, $v.Current.Name)
    }
    # Sin coincidencia completa (p. ej. «Opera GX» y la ventana dice «Gmail - Opera»): la que tenga más palabras del filtro.
    $palabras = @($f -split '[^a-z0-9]+' | Where-Object { $_.Length -ge 3 })
    $mejor = $null; $puntos = 0
    foreach ($x in $textos) {
      $n = @($palabras | Where-Object { $x[1].Contains($_) }).Count
      if ($n -gt $puntos) { $mejor = $x[0]; $puntos = $n }
    }
    if ($mejor) { return $mejor }
    $abiertas = ($textos | Select-Object -First 12 | ForEach-Object { $_[2] }) -join ' | '
    throw ('No encontré una ventana abierta que diga: ' + $filtro + '. Abiertas: ' + $abiertas)
  }
  foreach ($v in $lista) { if ($activa -and $v.Current.NativeWindowHandle -eq $activa) { return $v } }
  if ($lista.Count -gt 0) { return $lista[0] }
  throw 'No encontré ninguna ventana abierta en la PC.'
}

function Ver($o) {
  $excluir = @($o.excluir | ForEach-Object { [int]$_ })
  $raiz = Elegir $o.ventana ([int64]$o.activa) $excluir
  $app = ''
  try { $app = (Get-Process -Id $raiz.Current.ProcessId).ProcessName } catch {}
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $cola = New-Object System.Collections.Queue
  $cola.Enqueue($raiz)
  $vistos = 0
  $lista = New-Object System.Collections.ArrayList
  $tipos = '^(Button|Edit|ComboBox|CheckBox|RadioButton|MenuItem|TabItem|ListItem|Hyperlink|TreeItem|DataItem|SplitButton|Document|Slider|Spinner)$'
  while ($cola.Count -gt 0 -and $vistos -lt 600 -and $lista.Count -lt 150) {
    $el = $cola.Dequeue()
    $vistos++
    try {
      $c = $el.Current
      if ($vistos -gt 1 -and -not $c.IsOffscreen) {
        $r = $c.BoundingRectangle
        $tipo = $c.ControlType.ProgrammaticName -replace '^ControlType\.', ''
        $nombre = ([string]$c.Name -replace '\s+', ' ').Trim()
        if ($nombre.Length -gt 80) { $nombre = $nombre.Substring(0, 80) }
        if ($r.Width -gt 2 -and $r.Height -gt 2 -and ($nombre -or $tipo -match $tipos)) {
          [void]$lista.Add(@{ t = $tipo; n = $nombre; x = [int]($r.X + $r.Width / 2); y = [int]($r.Y + $r.Height / 2); p = [bool]$c.IsPassword })
        }
      }
      $hijo = $walker.GetFirstChild($el)
      $k = 0
      while ($hijo -ne $null -and $k -lt 80) { $cola.Enqueue($hijo); $hijo = $walker.GetNextSibling($hijo); $k++ }
    } catch {}
  }
  # Tamaño de la pantalla como lo ve la accesibilidad (para ajustar si Windows escala las coordenadas).
  $p = $A::RootElement.Current.BoundingRectangle
  return @{ ventana = [string]$raiz.Current.Name; app = $app; hwnd = [int64]$raiz.Current.NativeWindowHandle; ancho = [int]$p.Width; alto = [int]$p.Height; elementos = $lista }
}

while ($true) {
  $linea = [Console]::In.ReadLine()
  if ($linea -eq $null) { break }
  try {
    $o = $linea | ConvertFrom-Json
    if ($o.tipo -ne 'ver') { throw ('Orden desconocida: ' + $o.tipo) }
    $salida = @{ ok = $true; r = (Ver $o) } | ConvertTo-Json -Depth 6 -Compress
  } catch {
    $salida = @{ ok = $false; error = [string]$_.Exception.Message } | ConvertTo-Json -Compress
  }
  [Console]::Out.WriteLine($salida)
  [Console]::Out.Flush()
}
