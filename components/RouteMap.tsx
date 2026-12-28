import React, { useEffect, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import TmapRouteView from './TmapRouteView';
import { EMBED_MAP_URL } from './EmbedMap';
import { HybridRoute } from '../types';
import { capacitorGeo } from '../services/capacitorGeo';

interface Props {
  route: HybridRoute;
  height?: string;
}

const EMBED_ORIGIN = new URL(EMBED_MAP_URL).origin;

// iOS 앱은 출처가 capacitor://localhost라 카카오가 지도 SDK를 쓰지 못하게 함(EmbedMap.tsx 참고)
// → 등록된 웹 도메인에서 도는 지도 페이지를 iframe으로 띄우고, 경로 데이터와 위치를 이 컴포넌트가
// 넘겨줌. 웹/안드로이드(https://localhost는 등록됨)는 그대로 직접 렌더링.
const IosMapFrame: React.FC<Props> = ({ route, height = '40vh' }) => {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const readyRef = useRef(false);
  const routeRef = useRef(route);
  routeRef.current = route;
  const watchesRef = useRef(new Map<number, number>());

  const post = (msg: object) => frameRef.current?.contentWindow?.postMessage(msg, EMBED_ORIGIN);

  const sendRoute = () => {
    if (!readyRef.current) return;
    // JSON 왕복으로 structured clone 불가능한 값(함수 등)을 걸러냄
    post({ type: 'embed-map-route', route: JSON.parse(JSON.stringify(routeRef.current)) });
  };

  useEffect(() => {
    const watches = watchesRef.current;
    const headingHandlers = new Map<number, (e: Event) => void>();
    const onError = (id: number) => (e: unknown) =>
      post({ type: 'embed-geo-error', id, message: (e as { message?: string })?.message ?? '위치 오류' });
    const onOk = (id: number) => (p: GeolocationPosition) =>
      post({ type: 'embed-geo-result', id, latitude: p.coords.latitude, longitude: p.coords.longitude });

    const orientationEvent = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
    const startHeading = (id: number) => {
      const handler = (e: Event) => {
        const de = e as DeviceOrientationEvent & { webkitCompassHeading?: number };
        const h = de.webkitCompassHeading ?? (de.alpha != null ? (360 - de.alpha) % 360 : null);
        if (h != null) post({ type: 'embed-heading-result', id, heading: h });
      };
      headingHandlers.set(id, handler);
      window.addEventListener(orientationEvent, handler);
    };

    const onMessage = (e: MessageEvent) => {
      if (e.source !== frameRef.current?.contentWindow || e.origin !== EMBED_ORIGIN) return;
      const { type, id } = e.data ?? {};
      if (type === 'embed-map-ready') {
        readyRef.current = true;
        sendRoute();
      } else if (type === 'embed-geo-get') {
        capacitorGeo.getCurrentPosition(onOk(id), onError(id), { enableHighAccuracy: true, timeout: 10000 });
      } else if (type === 'embed-geo-watch') {
        watches.set(id, capacitorGeo.watchPosition(onOk(id), onError(id), { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 }));
      } else if (type === 'embed-geo-clear') {
        const watchId = watches.get(id);
        if (watchId !== undefined) capacitorGeo.clearWatch(watchId);
        watches.delete(id);
      } else if (type === 'embed-heading-watch') {
        // iOS 13+는 DeviceOrientationEvent도 위치 권한처럼 사용자 제스처 안에서 허가를 받아야 함
        const requestPermission = (DeviceOrientationEvent as any)?.requestPermission;
        if (typeof requestPermission === 'function') {
          requestPermission().then((state: string) => { if (state === 'granted') startHeading(id); }).catch(() => {});
        } else {
          startHeading(id);
        }
      } else if (type === 'embed-heading-clear') {
        const handler = headingHandlers.get(id);
        if (handler) window.removeEventListener(orientationEvent, handler);
        headingHandlers.delete(id);
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      watches.forEach(watchId => capacitorGeo.clearWatch(watchId));
      watches.clear();
      headingHandlers.forEach(handler => window.removeEventListener(orientationEvent, handler));
      headingHandlers.clear();
    };
  }, []);

  useEffect(() => { sendRoute(); }, [route]);

  return (
    <iframe
      ref={frameRef}
      src={EMBED_MAP_URL}
      title="경로 지도"
      style={{ width: '100%', height, border: 0, display: 'block' }}
    />
  );
};

const RouteMap: React.FC<Props> = (props) =>
  Capacitor.getPlatform() === 'ios' ? <IosMapFrame {...props} /> : <TmapRouteView {...props} />;

export default RouteMap;
