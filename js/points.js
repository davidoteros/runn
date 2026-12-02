// ==================== Puntos ====================

import { ICONSIZE, ICONANCHOR } from './config.js'
import { state } from './state.js'
import { fetchRoute, resetRouteGeometry } from './route.js'
import { savePointsLS, loadPointsLS, clearPointsLS } from './storage.js'

let pointList = document.getElementById('point-list')

let spanCounterPoints = document.getElementById('counter')

let btnClearRoute = document.getElementById('btn-clear-route')
let btnUndoPoint = document.getElementById('btn-undo-point')
let btnUndoPointFab = document.getElementById('btn-undo-point-fab')

// ==================== Estado ====================

//Puntos de la ruta, en orden: [{ id, lat, lng }]. No se modifica, siempre se crea un array nuevo
let points = []

// Máximo 20 acciones.
const MAX_UNDO = 20
let undoStack = []

//Guardamos los markers por id
const markers = new Map()

//Guarda el <li> que se está arrastrando mientras dura el drag
let draggedItem = null
//Marcador que indica dónde caería el punto si soltamos ahora; ver handleDragOver
let dragPlaceholder = null

function uid() {
    return crypto.randomUUID()
}

//Coordenadas de la ruta, formato [lng, lat]
function toRouteCoords(points) {
    return points.map(({ lat, lng }) => [lng, lat])
}

function sameRoute(a, b) {
    return (
        a.length === b.length &&
        a.every((p, i) => p.id === b[i].id && p.lat === b[i].lat && p.lng === b[i].lng)
    )
}

// ==================== Commit / Undo ====================

//Aplica el cambio y guarda lo anterior para poder deshacerlo
function commit(next) {

    if (sameRoute(points, next)) return

    pushSnapshot(points)
    points = next
    applyPoints()
}

//Cada vez que cambian los puntos: pintamos, guardamos en localStorage y recalculamos la ruta
function applyPoints() {
    render()

    let coords = toRouteCoords(points)
    savePointsLS(coords)
    fetchRoute(coords)
}

function pushSnapshot(snapshot) {
    undoStack.push(snapshot)
    if (undoStack.length > MAX_UNDO) undoStack.shift()
}

function undo() {
    if (undoStack.length === 0) return

    points = undoStack.pop()
    applyPoints()
}

// ==================== Acciones ====================

export function addPoint(lat, lng) {
    commit([...points, { id: uid(), lat, lng }])
}

function deletePoint(id) {
    commit(points.filter((p) => p.id !== id))
}

function movePoint(id, lat, lng) {
    commit(points.map((p) => (p.id === id ? { ...p, lat, lng } : p)))
}

function reorderPoints(ids) {
    commit(ids.map((id) => points.find((p) => p.id === id)).filter(Boolean))
}

export function restoreSavedPoints() {
    let saved = loadPointsLS()
    if (saved.length === 0) return

    points = saved.map(([lng, lat]) => ({ id: uid(), lat, lng }))
    render()
    fetchRoute(toRouteCoords(points))
}

//Borrar ruta: puntos + geometría/elevación
function clearRoute() {
    points = []
    //Un borrado total no es deshacible: las acciones previas dejarían de tener sentido
    undoStack = []
    render()

    clearPointsLS()
    resetRouteGeometry()
}

// ==================== Render ====================

function render() {
    renderMarkers()
    renderList()
    renderCounter()
    renderUndoButton()
}

//Quitamos los markers que sobran, creamos los que faltan y actualizamos el resto
function renderMarkers() {
    let ids = new Set(points.map((p) => p.id))

    markers.forEach((marker, id) => {
        if (ids.has(id)) return
        markers.delete(id)
        marker.remove()
    })

    points.forEach(({ id, lat, lng }, index) => {
        let marker = markers.get(id)

        if (!marker) {
            marker = createPointMarker(id, lat, lng)
            wireMarkerEvents(marker, id)
            markers.set(id, marker)
        }

        if (!marker.getLatLng().equals([lat, lng])) marker.setLatLng([lat, lng])

        let el = marker.getElement()
        el.querySelector('.marker-number').textContent = index + 1
        //Invierte los colores del último punto de la ruta
        el.classList.toggle('is-last', index === points.length - 1)
    })
}

function renderList() {
    pointList.replaceChildren(...points.map(createPointListItem))
}

function renderCounter() {
    spanCounterPoints.textContent = points.length
}

function renderUndoButton() {
    let disabled = undoStack.length === 0
    btnUndoPoint.disabled = disabled
    btnUndoPointFab.disabled = disabled
}

//Creamos el marker, el número se lo pone renderMarkers
function createPointMarker(id, lat, lng) {
    let marker = L.marker([lat, lng], {
        icon: L.divIcon({
            className: 'numbered-marker',
            html: '<span class="marker-number"></span>',
            iconSize: [ICONSIZE, ICONSIZE],
            iconAnchor: [ICONANCHOR, ICONANCHOR],
        }),
        draggable: true,
    })

    marker.addTo(state.map)
    marker.getElement().dataset.pointId = id

    return marker
}

//Creamos el <li> de la lista asociado a ese punto
function createPointListItem({ id, lat, lng }, index) {
    let li = document.createElement('li')
    li.classList.add('point-item')
    li.dataset.pointId = id
    li.draggable = true

    li.innerHTML = `
        <span class="drag-handle"><span class="icon-svg icon-svg-drag"></span></span>
        <span class="point-number">${index + 1}</span>
        <span class="point-coords">${lat.toFixed(4)}, ${lng.toFixed(4)}</span>
        <button class="delete-btn"><span class="icon-svg icon-svg-x"></span></button>
    `

    return li
}

// ==================== Eventos ====================

export function initPointsEvents() {
    //Evento para eliminar puntos
    pointList.addEventListener('click', (e) => {
        if (e.target.closest('.delete-btn')) {
            deletePoint(e.target.closest('li').dataset.pointId)
        }
    })

    //Eventos para reordenar los puntos con drag & drop
    pointList.addEventListener('dragstart', handleDragStart)
    pointList.addEventListener('dragover', handleDragOver)
    pointList.addEventListener('dragend', handleDragEnd)
    pointList.addEventListener('drop', handleDrop)

    //Botón para limpiar la ruta
    btnClearRoute.addEventListener('click', clearRoute)
    //Botón para deshacer: revierte la última acción realizada
    btnUndoPoint.addEventListener('click', undo)
    //Botón de deshacer flotando sobre el mapa, para móvil
    btnUndoPointFab.addEventListener('click', undo)

    //Al arrancar no hay nada que deshacer
    renderUndoButton()
}

//Eventos del marker: arrastrar mueve el punto, click derecho lo borra
function wireMarkerEvents(marker, id) {
    marker.on('dragstart', function () {
        marker.getElement().classList.add('dragging')
    })

    marker.on('dragend', function () {
        marker.getElement().classList.remove('dragging')

        let { lat, lng } = marker.getLatLng()
        movePoint(id, lat, lng)
    })

    marker.addEventListener('contextmenu', function () {
        deletePoint(id)
    })

    //Evitamos que el click sobre el marker le cree otro marquer encima
    marker.on('click', function (e) {
        L.DomEvent.stopPropagation(e)
    })
}

function handleDragStart(e) {
    let item = e.target.closest('.point-item')
    if (!item) return

    draggedItem = item
    e.dataTransfer.effectAllowed = 'move'
    //Altura de la fila real, para que el hueco ocupe justo lo mismo que ella
    let itemHeight = draggedItem.offsetHeight

    //Creamos el hueco y ocultamos la fila a la vez, con setTimeout para no estropear la foto de arrastre.
    //No movemos la fila hasta soltar: si sale del DOM, el navegador puede cancelar el drag
    setTimeout(() => {
        dragPlaceholder = document.createElement('li')
        dragPlaceholder.className = 'point-item drag-placeholder'
        dragPlaceholder.style.height = `${itemHeight}px`
        draggedItem.insertAdjacentElement('afterend', dragPlaceholder)

        draggedItem.classList.add('dragging')
    }, 0)
}

function handleDragOver(e) {
    //Necesario para permitir el drop, si no el navegador lo rechaza por defecto
    e.preventDefault()

    let target = e.target.closest('.point-item')
    if (!dragPlaceholder || !target || target === draggedItem || target === dragPlaceholder) return

    //Decidimos si insertar antes o después según en qué mitad del elemento estamos
    let rect = target.getBoundingClientRect()
    let isAfter = e.clientY - rect.top > rect.height / 2

    target.insertAdjacentElement(
        isAfter ? 'afterend' : 'beforebegin',
        dragPlaceholder,
    )
}

function handleDrop(e) {
    e.preventDefault()
}

function handleDragEnd() {
    //Ahora sí: movemos el punto real a la posición marcada por el hueco, de una sola vez
    if (draggedItem && dragPlaceholder) {
        pointList.insertBefore(draggedItem, dragPlaceholder)
    }
    if (dragPlaceholder) {
        dragPlaceholder.remove()
        dragPlaceholder = null
    }

    if (draggedItem) draggedItem.classList.remove('dragging')
    draggedItem = null

    reorderPoints(Array.from(pointList.children).map((li) => li.dataset.pointId))
}
