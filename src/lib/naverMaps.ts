// 브라우저 전용: 네이버 지도 JavaScript API 를 한 번만 로드한다.
// 키는 NCP 콘솔 > Maps > Application 의 Client ID (ncpKeyId). 공개키라 브라우저에 내려가도 되지만,
// Application 에 등록한 서비스 URL 에서만 동작한다.

let loader: Promise<void> | null = null;

export function loadNaverMaps(): Promise<void> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("브라우저에서만 사용할 수 있습니다."));
  }
  if (loader) return loader;

  const key = process.env.NEXT_PUBLIC_NAVER_MAP_CLIENT_ID;
  if (!key) {
    return Promise.reject(new Error("환경변수 NEXT_PUBLIC_NAVER_MAP_CLIENT_ID 가 설정되지 않았습니다."));
  }

  loader = new Promise<void>((resolve, reject) => {
    let settled = false;
    // 인증 실패는 스크립트 onload 뒤에 따로 알려 온다
    window.navermap_authFailure = () => {
      settled = true;
      loader = null;
      reject(
        new Error(
          "네이버 지도 인증에 실패했습니다. NCP 콘솔 > Maps > Application 에서 Client ID 와 서비스 URL(현재 주소) 등록을 확인하세요.",
        ),
      );
    };
    const script = document.createElement("script");
    script.src = `https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=${encodeURIComponent(key)}`;
    script.async = true;
    script.onload = () => {
      // 인증 실패 콜백이 onload 직후에 올 수 있어 한 틱 기다린다
      window.setTimeout(() => {
        if (settled) return;
        if (!window.naver?.maps) {
          loader = null;
          reject(new Error("네이버 지도 SDK 초기화에 실패했습니다."));
          return;
        }
        settled = true;
        resolve();
      }, 0);
    };
    script.onerror = () => {
      loader = null;
      reject(new Error("네이버 지도 SDK 를 불러오지 못했습니다. 네트워크와 Client ID 를 확인하세요."));
    };
    document.head.appendChild(script);
  });

  return loader;
}
