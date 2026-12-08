// 네이버 지도 JavaScript API v3 중 이 프로젝트에서 쓰는 부분만 선언한다.
// https://navermaps.github.io/maps.js.ncp/docs/

declare namespace naver.maps {
  class LatLng {
    constructor(lat: number, lng: number);
    lat(): number;
    lng(): number;
  }

  class LatLngBounds {
    constructor(sw?: LatLng, ne?: LatLng);
    extend(latlng: LatLng): this;
  }

  interface MapOptions {
    center?: LatLng;
    zoom?: number;
    minZoom?: number;
    maxZoom?: number;
    zoomControl?: boolean;
    mapDataControl?: boolean;
    scaleControl?: boolean;
    logoControlOptions?: { position: number };
  }

  class Map {
    constructor(el: HTMLElement | string, options?: MapOptions);
    setCenter(latlng: LatLng): void;
    getCenter(): LatLng;
    panTo(latlng: LatLng): void;
    setZoom(zoom: number, useEffect?: boolean): void;
    getZoom(): number;
    fitBounds(bounds: LatLngBounds, margin?: number): void;
    destroy(): void;
  }

  interface MarkerOptions {
    position: LatLng;
    map?: Map | null;
    title?: string;
  }

  class Marker {
    constructor(options: MarkerOptions);
    setMap(map: Map | null): void;
    getPosition(): LatLng;
  }

  interface InfoWindowOptions {
    content: string;
    borderWidth?: number;
    borderColor?: string;
    backgroundColor?: string;
    disableAnchor?: boolean;
    anchorSize?: { width: number; height: number };
  }

  class InfoWindow {
    constructor(options: InfoWindowOptions);
    open(map: Map, anchor: Marker | LatLng): void;
    close(): void;
  }

  namespace Event {
    function addListener(target: object, eventName: string, listener: (...args: unknown[]) => void): unknown;
  }
}

interface Window {
  naver?: { maps: typeof naver.maps };
  // 인증 실패(키 없음, 등록 안 된 도메인 등) 시 SDK 가 부르는 전역 콜백
  navermap_authFailure?: () => void;
}
