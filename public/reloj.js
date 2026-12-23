// Reloj en un hilo aparte: en una pestaña escondida los navegadores frenan los de la página a uno por segundo.
onmessage = ({ data }) => setInterval(() => postMessage(0), data)
