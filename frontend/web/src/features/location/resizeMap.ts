import type * as Leaflet from 'leaflet';

const fitOptions: Leaflet.FitBoundsOptions = {
  animate: false, paddingTopLeft: [64, 36], paddingBottomRight: [32, 44], maxZoom: 16,
};

export function fitMarkers(map: Leaflet.Map, layers: Map<string, Leaflet.CircleMarker>) {
  const points: Leaflet.LatLngTuple[] = [];
  for (const layer of layers.values()) {
    const { lat, lng } = layer.getLatLng();
    points.push([lat, lng]);
  }
  if (points.length) map.fitBounds(points, fitOptions);
}

export function resizeMap(map: Leaflet.Map, layers: Map<string, Leaflet.CircleMarker>, exploring: boolean) {
  map.invalidateSize({ animate: false });
  if (!exploring && layers.size) {
    fitMarkers(map, layers);
  }
  for (const layer of layers.values()) {
    if (layer.isPopupOpen()) layer.getPopup()?.update();
  }
}
