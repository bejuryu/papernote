# PAPER NOTE

> 별도 앱 설치나 백엔드 없이 브라우저에서 **Web Bluetooth**로 58mm 감열 프린터에 직접 인쇄하는 웹 노트 도구

[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-2ea44f?logo=githubpages&logoColor=white)](https://bejuryu.github.io/papernote/)
[![Web Bluetooth](https://img.shields.io/badge/API-Web%20Bluetooth-0082FC?logo=bluetooth&logoColor=white)](https://developer.mozilla.org/en-US/docs/Web/API/Web_Bluetooth_API)
[![No Build](https://img.shields.io/badge/Stack-Vanilla%20ES%20Modules-323330?logo=javascript&logoColor=F7DF1E)](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Modules)
[![AI Assisted](https://img.shields.io/badge/Developed%20with-AI-8250df)](#참고)

👉 **바로 사용하기**: [https://bejuryu.github.io/papernote/](https://bejuryu.github.io/papernote/)

---

## 주요 기능

### 5종 출력 템플릿
| 템플릿 | 설명 |
| :--- | :--- |
| **오늘 할 일** | 줄 단위 체크리스트 생성, `[x]` 완료 표시, `**굵게**` 강조 지원 |
| **자유 메모** | Markdown 문법(제목, 굵게, 체크리스트, 인용, 코드 블록, 표, 구분선) 및 정렬 지원 |
| **오늘 날씨** | [Open-Meteo](https://open-meteo.com/) 실시간 조회, 날씨 아이콘 및 시간대별 기온 막대 차트 |
| **시간표** | `시간 \| 내용` 형식의 2열 타임라인 일정표 (학교 시간표·하루 루틴 겸용) |
| **달력** | 월간 달력, 시작 요일(일/월) 선택, 오늘 날짜 반전 강조 및 날짜별 일정 메모 |

### 폰트 & 1-bit 열전사 렌더링
- **웹폰트 & 로컬 폰트**: 27종 기본 카탈로그(Google Fonts · Galmuri 픽셀 폰트), Google Fonts 패밀리명 직접 추가, 로컬 폰트 파일(`.ttf`, `.otf`, `.woff`, `.woff2`) 지원
- **고화질 1-bit 이진화**: 벡터 폰트 2x 슈퍼샘플링 + 국소 적응형 임계값(`AUTO` / 수동 조절), 픽셀 폰트 1x 선명 렌더링, 양쪽 스프로킷 테두리 옵션
- **WYSIWYG 미리보기**: 58mm(384px · 203 DPI) 실제 출력 크기(`mm`) 실시간 계산 및 1-bit 도트 미리보기

### 프린터 제어
- 발열 농도(`10–40`), 출력 후 용지 배출 줄 수, `Write ACK` / `WriteWithoutResponse` 전송 모드 선택
- 프린터 펌웨어·배터리 전압(`V` / `%`)·용지 상태 실시간 조회(`POLL`), 용지 없음(`err:02`) 감지 시 자동 중단
- 수동 용지 배출(`FEED`), 테스트 패턴 인쇄, BLE TX/RX 통신 로그 확인

---

## 지원 환경

| 항목 | 요구 사항 |
| :--- | :--- |
| **브라우저** | Chrome 또는 Edge (Web Bluetooth 지원 필수) |
| **동작 확인** | Windows 11 Chrome · Android Chrome · Linux Chrome ([설정 참고](#문제-해결)) *(macOS · iOS 미테스트)* |
| **접속 프로토콜** | `https://` 또는 `http://localhost` |
| **지원 프린터** | 58mm BLE 감열 프린터 (YHK / X6 · ISSC Transparent UART, 384px / 203 DPI) |

---

## 로컬 실행

빌드 도구나 의존성 설치 없이 정적 웹 서버만으로 바로 실행할 수 있습니다.

```bash
git clone https://github.com/bejuryu/papernote.git
cd papernote
python -m http.server 8000
```

브라우저에서 `http://localhost:8000`으로 접속하세요.

---

## 프로젝트 구조

```text
papernote/
├── index.html              # 앱 마크업
├── styles.css              # Pico CSS v2 레이어 기반 스타일 및 토큰
├── app.js                  # UI 상태 및 이벤트 컨트롤러
├── core/
│   ├── protocol.js         # ESC/POS · ISSC BLE 프로토콜 규격 및 패킷 빌더/파서
│   ├── fonts.js            # 웹폰트 서브셋 동적 로더 및 로컬 폰트 등록
│   └── raster.js           # OffscreenCanvas 레이아웃·줄바꿈·1-bit 이진화 엔진
├── adapter/
│   ├── ble_transport.js    # Web Bluetooth GATT 전송 어댑터
│   └── weather_api.js      # Open-Meteo 날씨 조회 어댑터
└── templates/
    ├── todo.js             # 오늘 할 일 템플릿
    ├── freetext.js         # 자유 메모 (Markdown) 템플릿
    ├── weather.js          # 오늘 날씨 템플릿
    ├── timetable.js        # 시간표 템플릿
    └── calendar.js         # 달력 템플릿
```

---

## 기술 스택

- **Core**: Vanilla JavaScript (ES Modules), Web Bluetooth API, OffscreenCanvas, `Intl.Segmenter`
- **UI**: [Pico CSS v2](https://picocss.com/)
- **Fonts & Data**: [Google Fonts](https://fonts.google.com/), [Galmuri](https://quiple.dev/galmuri), [Open-Meteo API](https://open-meteo.com/)

---

## 문제 해결

### Linux Chrome에서 연결 실패 (`Unknown error when connecting to the device.`)

Linux Chrome에서 프린터 검색은 되지만 연결이 실패하는 경우 아래 설정을 확인하세요.

1. **Chrome 플래그 활성화** (변경 후 브라우저 재시작)
   - `chrome://flags/#enable-experimental-web-platform-features` → **Enabled**
   - `chrome://flags/#enable-web-bluetooth-new-permissions-backend` → **Enabled**
2. **듀얼모드 프린터(YHK 등) LE 전용 고정 (BlueZ 5.82+)**
   - YHK 등 일부 프린터는 Bluetooth Classic(SPP)과 BLE를 같은 MAC 주소로 동시에 지원합니다. Linux에서는 BlueZ가 Classic(BR/EDR)으로 먼저 연결을 시도하다 `org.bluez.Error.BREDR.ProfileUnavailable`로 실패할 수 있습니다. (`chrome://device-log`의 Bluetooth 필터로 확인 가능)
   - `/etc/bluetooth/main.conf`의 `[General]` 섹션에 `Experimental = true`를 추가(`ControllerMode = dual` 유지)하고 서비스를 재시작합니다.
     ```bash
     sudo systemctl restart bluetooth
     ```
   - `bluetoothctl`에서 해당 프린터만 LE 전용으로 고정합니다. (기존 오디오·마우스 기기에는 영향 없음)
     ```bash
     bluetoothctl
     # scan on → 프린터 MAC 주소 확인 후 순서대로 입력:
     # trust <MAC>
     # bearer <MAC> le
     # scan off
     ```

---

## 참고

- 이 프로젝트는 AI 코딩 어시스턴트와 협업하여 설계·구현되었습니다.
