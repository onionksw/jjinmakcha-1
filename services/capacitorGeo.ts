import { Geolocation } from '@capacitor/geolocation';
import type { GeoAdapter } from '../components/TmapRouteView';

// 웹 Geolocation API(navigator.geolocation)를 쓰면 iOS 앱 안에서는 웹뷰 출처가
// "localhost"라서 권한 창에 앱 이름 대신 "localhost"가 뜨고, 허용해도 매번 다시
// 물어보는 문제가 있었음 — Capacitor 네이티브 플러그인으로 바꿔서 iOS/Android
// 모두 진짜 OS 위치 권한(앱 이름 표시, 한 번 허용하면 유지)을 타게 함. 웹에서는
// 플러그인 자체가 navigator.geolocation으로 자동 폴백하므로 동작 그대로 유지됨.
let nextWatchId = 1;
const watchIdMap = new Map<number, string>();

export const capacitorGeo: GeoAdapter = {
  getCurrentPosition(ok, err, opts) {
    Geolocation.getCurrentPosition({
      enableHighAccuracy: opts?.enableHighAccuracy,
      timeout: opts?.timeout,
      maximumAge: opts?.maximumAge,
    })
      .then(pos => ok({ coords: { latitude: pos.coords.latitude, longitude: pos.coords.longitude } }))
      .catch(err);
  },

  watchPosition(ok, err, opts) {
    const localId = nextWatchId++;
    Geolocation.watchPosition(
      {
        enableHighAccuracy: opts?.enableHighAccuracy,
        timeout: opts?.timeout,
        maximumAge: opts?.maximumAge,
      },
      (pos, error) => {
        if (error) { err(error); return; }
        if (pos) ok({ coords: { latitude: pos.coords.latitude, longitude: pos.coords.longitude } });
      },
    )
      .then(pluginId => watchIdMap.set(localId, pluginId))
      .catch(err);
    return localId;
  },

  clearWatch(localId) {
    const pluginId = watchIdMap.get(localId);
    if (pluginId) {
      Geolocation.clearWatch({ id: pluginId });
      watchIdMap.delete(localId);
    }
  },
};
