import React, { useState, useCallback, useEffect, useRef } from 'react';
import { MapPin, Navigation, Bus, Train, ArrowRight, ChevronLeft, Search, Beer, Car, Clock, Sparkles, User, CreditCard, Home, Settings, Edit2, Bell, ToggleLeft, ToggleRight, Store, Star, X, Utensils, BellRing, Shield, TrendingUp, Phone, Footprints, ChevronRight, FileText, Plus, Coffee, Wine, Mail, Camera, Trash2, Share2, ChevronDown } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { Browser } from '@capacitor/browser';
import { getOdsayTransitRoutes } from './services/odsayService';
import { reverseGeocode, setCachedCoordinates, getCoordinates, searchOpenPlaces, OpenPlace, OpenPlaceCategory } from './services/tmapService';
import { findLatestDeparture } from './services/latestDepartureService';
import { ensureAnonymousSession, signInWithKakao, signInWithNaver, signInWithGoogle, signInWithApple, signOutSupabase, deleteAccountOnServer, resolvePendingSocialLink, setupNativeAuthDeepLink, supabase } from './services/supabaseClient';
import { listFavorites, addFavorite, updateFavorite, deleteFavorite, Favorite, FavoriteKind } from './services/favoritesService';
import { logSavings, getMonthlySavings, getTotalSavings, getLevel, getUsageHistory, UsageHistoryItem } from './services/savingsService';
import { createSharedRoute, getSharedRoute } from './services/sharedRouteService';
import { registerForPush, addForegroundNotificationListener } from './services/pushService';
import { createPushAlarm } from './services/alarmService';
import { getSubwayArrivals, resolveSubwayDirection, lineNameToSubwayId } from './services/realtimeService';
import { AppState, HybridRoute, LDTResult, Place, SharedRouteSnapshot } from './types';
import CostChart from './components/CostChart';
import RouteCardCountdown, { CommuteCountdownState } from './components/RouteCardCountdown';
import { startCommuteNotification, updateCommuteNotification, stopCommuteNotification } from './services/commuteNotificationService';
import DaumPostcode from 'react-daum-postcode';
import RealTimeArrival from './components/RealTimeArrival';
import RouteMap from './components/RouteMap';
import PlaceSearchInput from './components/PlaceSearchInput';
import { API_BASE } from './services/apiBase';

// 이벤트 트래킹 (fire-and-forget) — 자체 구글시트 로그 + GA4 둘 다로 전송
const track = (event: 'visit' | 'search' | 'signup' | 'taxi', params?: Record<string, unknown>) => {
  fetch(`${API_BASE}/api/track`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event }),
  }).catch(() => {});

  (window as any).gtag?.('event', event, params);
};

// 카카오톡 공유 링크용 인코딩 — 서버/DB 없이 URL에 통째로 담아서 전달 (한글 안전한 base64url,
// 패딩 '=' 없음 — 카카오톡 등 메신저가 링크 자동인식할 때 '='에서 잘라먹는 경우가 있어서 URL-safe하게 처리)
const encodeSharedRoute = (snap: SharedRouteSnapshot): string =>
  btoa(unescape(encodeURIComponent(JSON.stringify(snap))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const decodeSharedRoute = (encoded: string): SharedRouteSnapshot | null => {
  try {
    let b64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    return JSON.parse(decodeURIComponent(escape(atob(b64))));
  } catch {
    return null;
  }
};

// 이동 취향(마이페이지) → 검색에서 도보 필터를 따로 안 건드렸을 때 쓸 기본 도보 임계값(분).
// undefined면 서비스 자체 기본값(20분, odsayService의 DEFAULT_WALK_THRESHOLD)을 그대로 씀.
const WALK_THRESHOLD_BY_PREFERENCE: Record<'BALANCED' | 'CHEAP' | 'SHORT', number | undefined> = {
  BALANCED: undefined,
  CHEAP: 25,
  SHORT: 10,
};

// Tab Definitions
type Tab = 'SEARCH' | 'OPEN_NOW' | 'HISTORY' | 'MY_PAGE';
type PlaceCategory = 'ALL' | 'PUB' | 'FOOD' | 'CAFE';
type PlaceSort = 'RECOMMEND' | 'DISTANCE' | 'RATING';

// Splash Messages
const SPLASH_MESSAGES = [
    "택시비 아껴서 내일 해장국 먹자! 🍲",
    "막차는 기다려주지 않아... 우리가 알려줄게! 🚌",
    "지갑 지키는 귀가 요정 등판! 🧚‍♀️",
    "집에 가야 내일 또 놀지! 🏠",
    "서울의 밤은 길고, 막차는 짧다 🌙",
    "아직 한 잔 더 할 수 있어? (막차는 타고!) 🍻",
    "편의점 들를 시간... 계산해드립니다 🏪"
];

// Curated list of high-quality nightlife/food images (Updated)
const PLACE_IMAGES = {
  PUB: [
    "https://images.unsplash.com/photo-1574096079513-d8259960295f?q=80&w=800&auto=format&fit=crop", // Neon Nightlife
    "https://images.unsplash.com/photo-1567620905732-2d1ec7ab7445?q=80&w=800&auto=format&fit=crop", // Pancakes & Beer vibe
    "https://images.unsplash.com/photo-1535921874130-362d250800a7?q=80&w=800&auto=format&fit=crop"  // Green Bottle (Soju style)
  ],
  SOUP: [
    "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?q=80&w=800&auto=format&fit=crop", // Healthy Bowl
    "https://images.unsplash.com/photo-1604579278540-b8754e0a8fd2?q=80&w=800&auto=format&fit=crop", // Spicy Stew
    "https://images.unsplash.com/photo-1626804475297-411dbe655c63?q=80&w=800&auto=format&fit=crop"  // Korean Soup
  ],
  CAFE: [
    "https://images.unsplash.com/photo-1493857671505-72967e2e2760?q=80&w=800&auto=format&fit=crop", // Latte Art
    "https://images.unsplash.com/photo-1554118811-1e0d58224f24?q=80&w=800&auto=format&fit=crop", // Cozy Cafe Light
    "https://images.unsplash.com/photo-1511920170033-f8396924c348?q=80&w=800&auto=format&fit=crop"  // Coffee Shop
  ],
  DEFAULT: [
    "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?q=80&w=800&auto=format&fit=crop", // Restaurant Interior
    "https://images.unsplash.com/photo-1555939594-58d7cb561ad1?q=80&w=800&auto=format&fit=crop", // Food Spread
    "https://images.unsplash.com/photo-1514362545857-3bc16c4c7d1b?q=80&w=800&auto=format&fit=crop"  // Cocktails
  ]
};

// 5 Fixed Mock Places
const MOCK_PLACES: Place[] = [
    {
        id: 'p1',
        name: '청춘포차 강남본점',
        type: '실내포차',
        rating: '4.8',
        address: '서울 강남구 강남대로 123',
        description: '새벽까지 불타는 청춘들의 성지! 얼큰한 어묵탕에 소주 한잔 어때요?',
        closingTime: '06:00',
        tags: ['#헌팅', '#가성비', '#새벽감성'],
        imageKeyword: 'pocha',
        representativeMenu: '얼큰 어묵탕',
        distance: '120m',
        imageUrl: "https://images.unsplash.com/photo-1623961990059-28356e226a77?q=80&w=800&auto=format&fit=crop" // Custom Oden Image
    },
    {
        id: 'p2',
        name: '24시 전주 콩나물국밥',
        type: '국밥',
        rating: '4.5',
        address: '서울 서초구 서초대로 456',
        description: '쓰린 속 달래주는 뜨끈한 국밥 한 그릇. 해장은 여기서부터 시작입니다.',
        closingTime: '24시간',
        tags: ['#해장', '#혼밥가능', '#24시'],
        imageKeyword: 'soup',
        representativeMenu: '콩나물국밥',
        distance: '350m'
    },
    {
        id: 'p3',
        name: '달빛 이자카야',
        type: '이자카야',
        rating: '4.9',
        address: '서울 강남구 테헤란로 789',
        description: '조용한 분위기에서 즐기는 하이볼과 꼬치구이. 막차 놓쳐도 괜찮아.',
        closingTime: '05:00',
        tags: ['#분위기깡패', '#데이트', '#하이볼'],
        imageKeyword: 'izakaya',
        representativeMenu: '모듬 꼬치 8종',
        distance: '500m'
    },
    {
        id: 'p4',
        name: '카페 미드나잇',
        type: '24시 카페',
        rating: '4.2',
        address: '서울 강남구 도산대로 101',
        description: '첫차 기다리기 딱 좋은 넓고 쾌적한 카페. 콘센트 완비!',
        closingTime: '24시간',
        tags: ['#카공', '#첫차대기', '#넓은좌석'],
        imageKeyword: 'cafe',
        representativeMenu: '아이스 아메리카노',
        distance: '50m'
    },
    {
        id: 'p5',
        name: '역전 할머니 맥주',
        type: '맥주',
        rating: '4.6',
        address: '서울 강남구 논현로 202',
        description: '가슴까지 시원해지는 살얼음 맥주! 간단하게 막잔하고 집에 가자.',
        closingTime: '04:00',
        tags: ['#살얼음맥주', '#가성비', '#2차추천'],
        imageKeyword: 'beer',
        representativeMenu: '치즈 라볶이',
        distance: '200m'
    }
];

const App: React.FC = () => {
  // Splash Screen State
  const [showSplash, setShowSplash] = useState(true);
  const [splashMessage, setSplashMessage] = useState('');

  // 첫 사용자 온보딩 (기기당 1회 — 세션이 아니라 영구 저장)
  const [showOnboarding, setShowOnboarding] = useState(() => {
    try { return !localStorage.getItem('onboardingSeen'); } catch { return false; }
  });
  const [onboardingStep, setOnboardingStep] = useState(0);
  const dismissOnboarding = () => {
    try { localStorage.setItem('onboardingSeen', '1'); } catch {}
    setShowOnboarding(false);
  };

  // 앱으로 보기 유도 배너 — jjinmakcha.com을 모바일 브라우저로 직접 열었을 때만(네이티브 앱
  // 안에서는 의미 없음). 닫으면 7일간 다시 안 뜨게 해서 재방문마다 거슬리지 않게 함
  const [showAppBanner, setShowAppBanner] = useState(() => {
    if (Capacitor.isNativePlatform()) return false;
    if (!/iPhone|iPad|iPod|Android/i.test(navigator.userAgent)) return false;
    try {
      const dismissedAt = Number(localStorage.getItem('appBannerDismissedAt') || 0);
      return Date.now() - dismissedAt > 7 * 24 * 60 * 60 * 1000;
    } catch { return true; }
  });
  const dismissAppBanner = () => {
    try { localStorage.setItem('appBannerDismissedAt', String(Date.now())); } catch {}
    setShowAppBanner(false);
  };
  const ONBOARDING_SLIDES = [
    {
      emojis: ['😅'],
      title: '즐거운 술자리, 늘 찾아오는 막차 걱정',
      desc: '막차타면 3,000원이면 갈 거리가\n한순간에 30,000원+ 심야할증으로.',
    },
    {
      emojis: ['🚇', '🚕'],
      title: '그래서 찐막차를 만들었어요',
      desc: '대중교통으로 최대한 가고,\n애매하게 끊기는 구간만 택시로 이어드려요.',
    },
    {
      emojis: ['🍻'],
      title: '택시비 아껴서 3차 가자!',
      desc: '매번 그날 가장 저렴하고 빠른\n귀가 경로를 찾아드릴게요.',
    },
  ];

  // Navigation State
  const [activeTab, setActiveTab] = useState<Tab>('SEARCH');
  
  // Search Flow State
  const [appState, setAppState] = useState<AppState>(AppState.HOME);
  const [startLoc, setStartLoc] = useState('');
  const [endLoc, setEndLoc] = useState('');
  const [routes, setRoutes] = useState<HybridRoute[]>([]);
  const [fullTaxiCost, setFullTaxiCost] = useState(0);
  const [selectedRoute, setSelectedRoute] = useState<HybridRoute | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  
  // Postcode Modal State
  const [postcodeTarget, setPostcodeTarget] = useState<'start' | 'end' | 'favorite' | null>(null);
  
  // Notice Detail State
  const [selectedNotice, setSelectedNotice] = useState<any | null>(null);
  const [showMyPageNotices, setShowMyPageNotices] = useState(false);
  const [showCustomerService, setShowCustomerService] = useState(false);
  const [showTaxiSelector, setShowTaxiSelector] = useState(false);
  
  // LDT (오늘의 찐막차) State
  const [ldtResult, setLdtResult] = useState<LDTResult | null>(null);
  const [ldtLoading, setLdtLoading] = useState(false);
  const [ldtRoutes, setLdtRoutes] = useState<HybridRoute[] | null>(null);
  const [ldtRoutesLoading, setLdtRoutesLoading] = useState(false);

  // 필터 State
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterMaxTaxi, setFilterMaxTaxi] = useState<number>(99999);
  const [filterMaxWalk, setFilterMaxWalk] = useState<number>(99);
  const [filterMaxTransfer, setFilterMaxTransfer] = useState<number>(9);
  const [filterExcludeTaxi, setFilterExcludeTaxi] = useState<boolean>(false);
  const [filterDepartureTime, setFilterDepartureTime] = useState<string>('');
  const [isRefetchingRoutes, setIsRefetchingRoutes] = useState(false);
  const [filterModalType, setFilterModalType] = useState<'taxi' | 'walk' | null>(null);
  const [filterPickerTemp, setFilterPickerTemp] = useState<number>(99999);
  const pickerScrollRef = useRef<HTMLDivElement>(null);

  // Pull-to-refresh
  const [pullDeltaY, setPullDeltaY] = useState(0);
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const resultsScrollRef = useRef<HTMLDivElement>(null);
  const pullStartYRef = useRef(0);
  const [pendingFilters, setPendingFilters] = useState({
    departureTime: '',
    maxTaxi: 99999,
    maxWalk: 99,
    maxTransfer: 9,
    excludeTaxi: false,
  });

  // Notification Modal State
  const [isNotiModalOpen, setIsNotiModalOpen] = useState(false);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [activeRouteId, setActiveRouteId] = useState<string | null>(null);
  const [showCustomMinuteInput, setShowCustomMinuteInput] = useState(false);
  const [customMinuteInput, setCustomMinuteInput] = useState('');

  // Open Now / Places State
  const [nearbyPlaces, setNearbyPlaces] = useState<Place[]>([]);
  const [isPlacesLoading, setIsPlacesLoading] = useState(false);
  const [selectedPlace, setSelectedPlace] = useState<Place | null>(null);
  const [placeCategory, setPlaceCategory] = useState<PlaceCategory>('ALL');
  const [placeSort, setPlaceSort] = useState<PlaceSort>('RECOMMEND');
  

  // Auth State
  const [isLoggedIn, setIsLoggedIn] = useState(true);
  const [loginProvider, setLoginProvider] = useState<string>('');
  const [showLoginOverlay, setShowLoginOverlay] = useState(false);
  const [showLoginPrompt, setShowLoginPrompt] = useState(false);
  const [showDeleteAccountConfirm, setShowDeleteAccountConfirm] = useState(false);

  // User Settings State
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  
  // Advanced My Page State
  const [nickname, setNickname] = useState('프로 막차러');
  const [tempNickname, setTempNickname] = useState('');
  const [profileImage, setProfileImage] = useState('');
  const [tempProfileImage, setTempProfileImage] = useState('');
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [emergencyPhone, setEmergencyPhone] = useState('010-xxxx-xxxx');
  const [isEditingPhone, setIsEditingPhone] = useState(false);
  const [tempPhone, setTempPhone] = useState('');
  const [walkPreference, setWalkPreference] = useState<'BALANCED' | 'SHORT' | 'CHEAP'>('BALANCED');

  // 공유 링크로 들어왔을 때 보여줄 정적 경로 요약 (로그인/서버조회 없음)
  const [sharedSnapshot, setSharedSnapshot] = useState<SharedRouteSnapshot | null>(null);

  // 즐겨찾기 State (Supabase)
  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [showFavoritesSheet, setShowFavoritesSheet] = useState(false);
  const [favoritesLoading, setFavoritesLoading] = useState(false);
  const [favoriteForm, setFavoriteForm] = useState<Favorite | 'new' | null>(null);
  const [favoriteFormLabel, setFavoriteFormLabel] = useState('');
  const [favoriteFormAddress, setFavoriteFormAddress] = useState('');
  const [favoriteFormKind, setFavoriteFormKind] = useState<FavoriteKind>('CUSTOM');

  // 이용 히스토리 State (Supabase savings_log)
  const [showHistorySheet, setShowHistorySheet] = useState(false);
  const [historyItems, setHistoryItems] = useState<UsageHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyOffset, setHistoryOffset] = useState(0);
  const HISTORY_PAGE_SIZE = 20;

  // 절약금액 기록 / 귀가 중 모드 State
  const [monthlySavings, setMonthlySavings] = useState(0);
  const [totalSavings, setTotalSavings] = useState(0);
  const [isCommuting, setIsCommuting] = useState(false);
  // "귀가하기" 누른 시점의 경로를 따로 붙잡아둠 — 이후 다른 경로를 검색/조회해도
  // 상단 고정 카운트다운은 실제로 귀가 중인 경로 기준을 유지해야 하므로 selectedRoute와 분리
  const [commutingRoute, setCommutingRoute] = useState<HybridRoute | null>(null);
  const [commutingCollapsed, setCommutingCollapsed] = useState(false);
  const commuteNotifStarted = useRef(false);
  const [savingsToast, setSavingsToast] = useState<{ amount: number; duplicate: boolean } | null>(null);

  // 피커 모달 열릴 때 현재 선택값으로 스크롤
  useEffect(() => {
    if (!filterModalType || !pickerScrollRef.current) return;
    const options = filterModalType === 'taxi'
      ? [99999, 5000, 10000, 15000, 20000]
      : [99, 5, 10, 15, 20, 30];
    const idx = options.indexOf(filterPickerTemp);
    if (idx >= 0) {
      const el = pickerScrollRef.current.children[idx] as HTMLElement | undefined;
      el?.scrollIntoView({ behavior: 'instant' as ScrollBehavior, block: 'nearest', inline: 'center' });
    }
  }, [filterModalType]);

  // Splash Screen Effect + 방문자 트래킹
  useEffect(() => {
    setSplashMessage(SPLASH_MESSAGES[Math.floor(Math.random() * SPLASH_MESSAGES.length)]);
    track('visit');

    // 짧은 공유 링크(/s/xxxxxxxxxx)로 들어온 경우 — 서버에서 조회해서 정적 경로 요약 화면으로 진입
    const shortShareMatch = window.location.pathname.match(/^\/s\/([a-f0-9]+)$/);
    if (shortShareMatch) {
      getSharedRoute(shortShareMatch[1]).then(snap => {
        if (snap) {
          setSharedSnapshot(snap);
          setAppState(AppState.SHARED_VIEW);
        }
      });
    }

    // 예전 방식(?shared=...로 경로 정보 전체를 URL에 직접 실음)으로 들어온 링크도 계속 지원
    const sharedParam = new URLSearchParams(window.location.search).get('shared');
    if (sharedParam) {
      const snap = decodeSharedRoute(sharedParam);
      if (snap) {
        setSharedSnapshot(snap);
        setAppState(AppState.SHARED_VIEW);
      }
    }

    // 카카오톡 공유(Kakao.Share)용 JS SDK 초기화 — 지도용 kakao.maps와는 별개의 SDK/전역객체
    const Kakao = (window as any).Kakao;
    // 키가 없으면 Kakao.init이 예외를 던지고, 이 effect 안에서 던져진 예외는 React 트리 전체를
    // 언마운트시켜 앱이 흰 화면이 됨(실제로 CI 빌드에 키가 빠져서 iOS에서 발생) — 공유 기능만
    // 못 쓰는 걸로 끝나도록 키가 있을 때만 초기화
    if (Kakao && import.meta.env.VITE_KAKAO_JS_KEY && !Kakao.isInitialized()) {
      Kakao.init(import.meta.env.VITE_KAKAO_JS_KEY);
    }

    // 즐겨찾기용 익명 세션 확보 → 성공하면 즐겨찾기·절약금액 프리로드 (fire-and-forget, splash를 막지 않음)
    ensureAnonymousSession().then(uid => {
      if (uid) {
        listFavorites().then(setFavorites).catch(() => {});
        getMonthlySavings().then(setMonthlySavings).catch(() => {});
        getTotalSavings().then(setTotalSavings).catch(() => {});
      }
    });

    const timer = setTimeout(() => {
      setShowSplash(false);
    }, 2500);

    return () => clearTimeout(timer);
  }, []);

  // 실제 Supabase 로그인 상태 동기화 — 카카오 로그인 완료(리다이렉트 복귀 포함) 시
  // 여기서 실계정 정보를 반영함. 익명 세션만 있을 때는 손대지 않음(베타 임시 로그인 기본값 유지).
  useEffect(() => {
    if (!supabase) return;
    // 네이티브 앱에서 소셜 로그인 완료 후 커스텀 스킴으로 돌아왔을 때 세션을 반영하는
    // 리스너 — 앱 시작 시 한 번만 등록하면 됨(웹에서는 내부적으로 아무 동작 안 함)
    setupNativeAuthDeepLink();
    // 소셜 로그인이 "이미 다른 계정에 연결된 프로바이더"로 실패했다면(재로그인 케이스)
    // 그 기존 계정으로 로그인 재시도 — 실패해도 세션이 조용히 익명으로 남는 문제를 해결
    resolvePendingSocialLink();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const user = session?.user;
      if (user && !user.is_anonymous) {
        setIsLoggedIn(true);
        // 웹에서는 로그인 후 리다이렉트로 페이지가 새로고침되면서 이 모달들도 같이
        // 사라지는데, 네이티브 앱은 새로고침이 없어서 로그인이 실제로 끝난 뒤에도
        // 로그인 유도 팝업/로그인 화면이 남아있던 문제 — 로그인 성공 시 직접 닫아줌
        setShowLoginPrompt(false);
        setShowLoginOverlay(false);
        const identity = user.app_metadata?.provider as string | undefined;
        const providerNames: Record<string, string> = { kakao: '카카오', google: '구글', naver: '네이버', apple: '애플', 'custom:naver': '네이버' };
        setLoginProvider(identity ? (providerNames[identity] ?? identity) : '');
        // 실제 로그인 성공 시점 트래킹 — INITIAL_SESSION(이미 로그인된 채로 새로고침)은
        // 제외하고 진짜 로그인 액션(SIGNED_IN)만 집계
        if (event === 'SIGNED_IN') track('signup', { provider: identity });
        const meta = user.user_metadata || {};
        const displayName = meta.name || meta.full_name || meta.nickname || meta.preferred_username || meta.user_name;
        if (displayName) setNickname(displayName);
        const avatar = meta.avatar_url || meta.picture;
        if (avatar) {
          setProfileImage(avatar);
        } else if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') {
          // 로그인 시점에 프로바이더가 사진을 안 주면(애플 등) 기본 프로필 아이콘이 뜨도록 초기화.
          // TOKEN_REFRESHED 등 세션 유지 이벤트에서는 건드리지 않아 마이페이지에서 직접 수정한
          // 프로필 사진이 세션 중간에 되돌아가지 않게 함.
          setProfileImage('');
        }
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  // 앱이 켜져있는 동안 푸시가 도착하면(예: 막차 알림) 시스템 알림이 자동으로 안 떠서
  // 직접 화면에 띄워줌 — 앱이 꺼져있을 땐 OS가 알아서 띄워주므로 이 리스너와 무관
  useEffect(() => {
    addForegroundNotificationListener((title, body) => {
      alert(`${title}\n${body}`);
    });
  }, []);

  // Mock History Data
  const historyData = [
      { id: 1, date: '10.27 (금)', route: '강남역 → 사당역', cost: '12,500원', saved: '8,000원', icon: '🍺', type: 'usage' },
      { id: 2, date: '10.20 (금)', route: '홍대입구 → 일산', cost: '18,000원', saved: '15,000원', icon: '🎤', type: 'usage' },
      { id: 3, date: '어제', title: '막차 시간 변경 알림', desc: 'N26번 버스 배차 간격이 조정되었어요.', type: 'alert', content: '안녕하세요. 찐막차 팀입니다.\n\n최근 서울시 심야버스(N버스) 운행 정책 변경으로 인해 N26번 버스의 배차 간격이 기존 30분에서 25분으로 단축되었습니다.\n\n더욱 빠르고 쾌적한 귀가를 위해 찐막차 앱 경로 탐색에도 해당 변경사항이 즉각 반영되었습니다.\n\n앞으로도 더 나은 서비스를 제공하기 위해 노력하겠습니다. 감사합니다.' },
      { id: 4, date: '10.15 (일)', title: '찐막차 v1.2 업데이트 안내', desc: '새로운 기능들이 추가되었어요!', type: 'alert', content: '안녕하세요. 찐막차 팀입니다.\n\n이번 v1.2 업데이트에서는 다음과 같은 기능들이 추가되었습니다.\n\n1. 주소 검색 기능 추가: 이제 출발지와 도착지를 더 쉽게 검색할 수 있습니다.\n2. UI 개선: 더 깔끔하고 사용하기 편한 디자인으로 변경되었습니다.\n3. 버그 수정: 간헐적으로 발생하던 경로 탐색 오류를 수정했습니다.\n\n앞으로도 많은 이용 부탁드립니다!' },
  ];

  // Smart Image Logic: Context-aware selection
  const getSmartPlaceImage = (place: Place) => {
      // 1. Check for custom image
      if (place.imageUrl) return place.imageUrl;

      const name = place.name;
      const type = place.type;
      const id = place.id;
      
      // Hash function for deterministic random selection within a category
      let hash = 0;
      for (let i = 0; i < id.length; i++) {
          hash = id.charCodeAt(i) + ((hash << 5) - hash);
      }
      
      // Keyword Matching logic
      if (name.includes('별밤') || type.includes('술집') || type.includes('주점') || type.includes('포차') || type.includes('호프') || type.includes('Izakaya') || type.includes('Pub')) {
          const index = Math.abs(hash) % PLACE_IMAGES.PUB.length;
          return PLACE_IMAGES.PUB[index];
      }
      
      if (name.includes('해장국') || name.includes('국밥') || name.includes('순대') || type.includes('한식') || type.includes('Gukbap')) {
          const index = Math.abs(hash) % PLACE_IMAGES.SOUP.length;
          return PLACE_IMAGES.SOUP[index];
      }
      
      if (name.includes('다방') || name.includes('카페') || name.includes('커피') || type.includes('Cafe') || type.includes('디저트')) {
          const index = Math.abs(hash) % PLACE_IMAGES.CAFE.length;
          return PLACE_IMAGES.CAFE[index];
      }
      
      // Fallback
      const index = Math.abs(hash) % PLACE_IMAGES.DEFAULT.length;
      return PLACE_IMAGES.DEFAULT[index];
  };

  const parseDistance = (distStr: string): number => {
    const num = parseFloat(distStr.replace(/[^0-9.]/g, ''));
    if (distStr.includes('km')) return num * 1000;
    return num;
  };

  // Handlers
  const handleSearch = useCallback(async () => {
    if (!startLoc || !endLoc) {
        setError("출발지와 도착지를 모두 입력해주세요! 🥺");
        return;
    }
    setError('');
    setIsLoading(true);
    setAppState(AppState.SEARCHING);
    
    // Reset places when searching new route
    setNearbyPlaces([]);

    try {
      // Fetch Routes from TMAP Transit API
      const walkThreshold = filterMaxWalk < 99 ? filterMaxWalk : WALK_THRESHOLD_BY_PREFERENCE[walkPreference];
      const routeData = await getOdsayTransitRoutes(startLoc, endLoc, new Date(), walkThreshold);
      const { routes: fetchedRoutes, fullTaxiCost: fetchedCost } = routeData;

      if (fetchedRoutes.length === 0) {
          setError("경로를 못 찾겠어요... 😭 조금 더 정확히 알려주세요!");
          setAppState(AppState.HOME);
      } else {
          track('search');
          setRoutes(fetchedRoutes);
          setFullTaxiCost(fetchedCost);
          setNearbyPlaces([]);
          fetchRealOpenPlaces(); // 백그라운드에서 "아쉬우면 한잔 더?" 채우기
          setAppState(AppState.RESULTS);

          // LDT 계산 — 백그라운드 비동기
          setLdtResult(null);
          setLdtRoutes(null);
          setLdtLoading(true);
          const firstWalkMinutes = fetchedRoutes[0]?.segments
              .filter(s => s.type === 'walk')
              .slice(0, 1)
              .reduce((acc, s) => acc + s.durationMinutes, 0) ?? 0;
          findLatestDeparture(startLoc, endLoc, firstWalkMinutes)
              .then(async result => {
                  setLdtResult(result);
                  if (result && result.latestDepartureMs) {
                      setLdtRoutesLoading(true);
                      try {
                          const ldtDate = new Date(result.latestDepartureMs);
                          const { routes: lr } = await getOdsayTransitRoutes(startLoc, endLoc, ldtDate);
                          setLdtRoutes(lr);
                      } catch { /* 실패해도 시각 표시는 유지 */ }
                      finally { setLdtRoutesLoading(false); }
                  }
              })
              .finally(() => setLdtLoading(false));
      }
    } catch (e: any) {
      console.error(e);
      const detail = e?.message ? `\n(${e.message})` : '';
      setError(`오류가 났어요... 다시 시도해주세요! 😵‍💫${detail}`);
      setAppState(AppState.HOME);
    } finally {
      setIsLoading(false);
    }
  }, [startLoc, endLoc]);

  // 필터 패널 열릴 때 현재 적용값으로 pending 동기화
  useEffect(() => {
    if (filterOpen) {
      setPendingFilters({
        departureTime: filterDepartureTime,
        maxTaxi: filterMaxTaxi,
        maxWalk: filterMaxWalk,
        maxTransfer: filterMaxTransfer,
        excludeTaxi: filterExcludeTaxi,
      });
    }
  }, [filterOpen]);

  // 필터 적용 (패널 "적용" 버튼)
  const handleApplyFilters = useCallback(async () => {
    const needsRefetch = pendingFilters.departureTime !== filterDepartureTime
      || pendingFilters.maxWalk !== filterMaxWalk
      || pendingFilters.excludeTaxi !== filterExcludeTaxi;
    setFilterMaxTaxi(pendingFilters.maxTaxi);
    setFilterMaxWalk(pendingFilters.maxWalk);
    setFilterMaxTransfer(pendingFilters.maxTransfer);
    setFilterExcludeTaxi(pendingFilters.excludeTaxi);
    setFilterDepartureTime(pendingFilters.departureTime);
    setFilterOpen(false);

    if (needsRefetch && startLoc && endLoc) {
      setIsRefetchingRoutes(true);
      try {
        let depDate: Date | undefined;
        if (pendingFilters.departureTime) {
          const [h, m] = pendingFilters.departureTime.split(':').map(Number);
          depDate = new Date();
          depDate.setHours(h, m, 0, 0);
          if (depDate.getTime() < Date.now()) depDate.setDate(depDate.getDate() + 1);
        }
        const newWalkThreshold = pendingFilters.maxWalk < 99 ? pendingFilters.maxWalk : WALK_THRESHOLD_BY_PREFERENCE[walkPreference];
        const { routes: r, fullTaxiCost: c } = await getOdsayTransitRoutes(startLoc, endLoc, depDate, newWalkThreshold, pendingFilters.excludeTaxi);
        if (r.length > 0) { setRoutes(r); setFullTaxiCost(c); }
        else { setRoutes([]); setError('해당 시각에 운행 중인 경로가 없습니다. 출발 시간을 변경해보세요.'); }
      } catch (e: any) {
        setRoutes([]);
        setError(e?.message || '해당 시각에 운행 중인 경로가 없습니다. 심야버스(N버스) 또는 택시를 이용해보세요.');
      }
      finally { setIsRefetchingRoutes(false); }
    }
  }, [pendingFilters, filterDepartureTime, startLoc, endLoc]);

  // Pull-to-refresh 핸들러 (현재 필터 기준으로 재조회)
  const handlePullRefresh = useCallback(async () => {
    if (!startLoc || !endLoc) return;
    setIsPullRefreshing(true);
    try {
      let depDate: Date | undefined;
      if (filterDepartureTime) {
        const [h, m] = filterDepartureTime.split(':').map(Number);
        depDate = new Date();
        depDate.setHours(h, m, 0, 0);
        if (depDate.getTime() < Date.now()) depDate.setDate(depDate.getDate() + 1);
      }
      const walkThreshold = filterMaxWalk < 99 ? filterMaxWalk : WALK_THRESHOLD_BY_PREFERENCE[walkPreference];
      const { routes: r, fullTaxiCost: c } = await getOdsayTransitRoutes(startLoc, endLoc, depDate, walkThreshold, filterExcludeTaxi);
      if (r.length > 0) { setRoutes(r); setFullTaxiCost(c); }
    } catch { /* ignore */ }
    finally { setIsPullRefreshing(false); }
  }, [startLoc, endLoc, filterDepartureTime, filterMaxWalk, filterExcludeTaxi]);

  // 필터 적용된 경로 목록 (택시 제외는 서비스 레벨에서 이미 처리됨)
  const filteredRoutes = routes.filter((r: HybridRoute) => {
    if (!filterExcludeTaxi && r.taxiWalkCost > filterMaxTaxi) return false;
    const remainWalk = r.segments.filter((s: { type: string }) => s.type === 'walk').reduce((sum: number, s: { durationMinutes: number }) => sum + s.durationMinutes, 0);
    if (remainWalk > filterMaxWalk) return false;
    if (r.transferCount > filterMaxTransfer) return false;
    return true;
  });

  // 네이버 검색 결과(OpenPlace)엔 평점/마감시간/대표메뉴가 없어서, 있는 척
  // 꾸미지 않고 실제로 아는 정보(이름·카테고리·주소·거리)만 채워넣음
  const mapOpenPlaceToPlace = (op: OpenPlace): Place => {
      const catParts = op.category.split('>').map(s => s.trim()).filter(Boolean);
      const shortType = catParts[catParts.length - 1] || '가게';
      const distanceLabel = op.distanceM < 1000 ? `${Math.round(op.distanceM)}m` : `${(op.distanceM / 1000).toFixed(1)}km`;
      return {
          id: op.id,
          name: op.name,
          type: shortType,
          rating: '',
          address: op.address,
          description: catParts.join(' · '),
          closingTime: '',
          tags: catParts.slice(0, 2),
          imageKeyword: shortType,
          representativeMenu: '',
          distance: distanceLabel,
      };
  };

  // "페이홍러우 을지로점" 같은 구체적 상호명은 "{상호명} 포차"로 검색하면
  // 네이버에서 결과가 안 나옴 — 좌표를 동네 이름으로 역지오코딩해서 그걸 앵커로 씀
  const extractAreaAnchor = (address: string): string => {
      const tokens = address.split(/\s+/).filter(t => t && !/^\d/.test(t));
      return tokens.slice(-2).join(' ');
  };

  const fetchRealOpenPlaces = async (categories?: OpenPlaceCategory[]) => {
      const anchor = startLoc.trim();
      if (!anchor) { setNearbyPlaces([]); return; }
      try {
          const coords = await getCoordinates(anchor);
          if (!coords) { setNearbyPlaces([]); return; }
          const areaAddress = await reverseGeocode(coords.lat, coords.lon);
          const areaAnchor = extractAreaAnchor(areaAddress) || anchor;
          const results = await searchOpenPlaces(areaAnchor, coords.lat, coords.lon, categories);
          setNearbyPlaces(results.map(mapOpenPlaceToPlace));
      } catch (e) {
          console.error('영업중 장소 검색 오류:', e);
          setNearbyPlaces([]);
      }
  };

  const handleFetchPlacesTab = async () => {
      // Called when clicking "Open Now" tab manually if empty
      if (nearbyPlaces.length > 0) return;

      setIsPlacesLoading(true);
      await fetchRealOpenPlaces();
      setIsPlacesLoading(false);
  };

  // Trigger fetch when tab changes to OPEN_NOW
  useEffect(() => {
      if (activeTab === 'OPEN_NOW') {
          handleFetchPlacesTab();
      }
  }, [activeTab]);

  const handleUseCurrentLocation = () => {
      if (!navigator.geolocation) {
          alert('이 브라우저는 위치 기능을 지원하지 않아요.');
          return;
      }
      setStartLoc('📍 위치 확인 중...');
      navigator.geolocation.getCurrentPosition(
          async (pos) => {
              const { latitude: lat, longitude: lon } = pos.coords;
              const label = await reverseGeocode(lat, lon);
              setCachedCoordinates(label, { lat, lon });
              setStartLoc(label);
          },
          (err) => {
              setStartLoc('');
              if (err.code === 1) {
                  alert('위치 권한을 허용해주세요.\n설정 > 브라우저 > 위치 접근 허용');
              } else {
                  alert('위치를 가져올 수 없어요. 다시 시도해주세요.');
              }
          },
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
  };

  const handleSelectRoute = (route: HybridRoute) => {
    setSelectedRoute(route);
    setAppState(AppState.DETAILS);
  };

  const handleOpenNotificationModal = (e: React.MouseEvent, routeId: string) => {
      e.stopPropagation(); // Prevent route selection
      setActiveRouteId(routeId);
      setShowCustomMinuteInput(false);
      setCustomMinuteInput('');
      setIsNotiModalOpen(true);
  };

  const handleSetNotification = async (minutes: number) => {
      setIsNotiModalOpen(false);

      const route = routes.find(r => r.id === activeRouteId);
      if (!route) {
          alert('경로 정보를 찾을 수 없어요.');
          return;
      }

      // route.departureTime은 "검색을 실행한 시각"일 뿐 실제 탑승 시각이 아님(항상 지금
      // 시각으로 채워짐) — 지하철은 RouteCardCountdown과 동일하게 실시간 도착정보로,
      // 그 외(버스 등)는 해당 구간의 실제 예정 시각(firstTransitSeg.departureTime)으로 계산.
      // 단, 사용자가 필터에서 특정 출발 시각을 지정한 경우(filterDepartureTime)엔 실시간
      // 조회가 "지금" 기준이라 검색한 시각과 무관해서 오히려 틀린 값이 나오므로(실제로
      // 15:30 출발로 검색했는데 지금 당장 오는 열차를 기준 삼아 "이미 막차 5분 이내"라고
      // 잘못 판단한 버그로 확인됨) 이때도 예정 시각 기준으로 계산
      const isScheduledSearch = !!filterDepartureTime;
      const firstTransitSeg = route.segments.find(s => s.type !== 'walk');
      let departureMs: number | null = null;

      if (!isScheduledSearch && firstTransitSeg?.type === 'subway' && firstTransitSeg.startName) {
          const clean = firstTransitSeg.startName.replace(/역$/, '').trim();
          const dir = resolveSubwayDirection(firstTransitSeg.lineName, firstTransitSeg.wayCode);
          const sid = lineNameToSubwayId(firstTransitSeg.lineName || '') || undefined;
          const arrivals = await getSubwayArrivals(clean, dir, sid);
          const catchable = arrivals.find(a => a.minutesLeft >= route.walkMinutes) || arrivals[arrivals.length - 1];
          if (catchable) departureMs = Date.now() + catchable.minutesLeft * 60000;
      } else if (firstTransitSeg?.departureTime) {
          const [h, m] = firstTransitSeg.departureTime.split(':').map(Number);
          const target = new Date();
          target.setHours(h, m, 0, 0);
          if (target.getTime() < Date.now()) target.setDate(target.getDate() + 1);
          departureMs = target.getTime();
      }

      if (departureMs === null) {
          alert('막차 시간 정보를 찾을 수 없어요.');
          return;
      }

      const now = new Date();
      const notifAt = new Date(departureMs - minutes * 60 * 1000);
      if (notifAt.getTime() <= now.getTime()) {
          alert(`이미 막차 ${minutes}분 이내예요! 🏃 지금 바로 출발하세요!`);
          return;
      }

      // 브라우저 타이머(앱을 꺼두면 안 울림) 대신 서버에 예약해두고, 정확한 시각에
      // 실제 푸시로 발송 — 웹(PWA)에서는 registerForPush가 null을 반환해 조용히 스킵됨
      const token = await registerForPush();
      if (!token) {
          alert('푸시 알림 권한이 필요해요. 설정에서 알림을 허용해주세요.');
          return;
      }

      const ok = await createPushAlarm(
          token,
          notifAt,
          '찐막차 알림 🚌',
          `출발 ${minutes}분 전이에요! 지금 출발하세요!`,
      );

      if (ok) {
          const minLeft = Math.round((notifAt.getTime() - now.getTime()) / 60000);
          alert(`출발 ${minutes}분 전(${minLeft}분 후)에 알림을 드릴게요! 🔔`);
      } else {
          alert('알림 설정에 실패했어요. 잠시 후 다시 시도해주세요.');
      }
  };

  const handleBack = () => {
      if (appState === AppState.DETAILS) setAppState(AppState.RESULTS);
      else if (appState === AppState.LDT_DETAIL) setAppState(AppState.RESULTS);
      else if (appState === AppState.RESULTS) setAppState(AppState.HOME);
      else if (appState === AppState.PLACE_DETAIL) {
          // If we came from Open Now Tab
          if (activeTab === 'OPEN_NOW') setSelectedPlace(null);
          // If we came from Search Results
          else setAppState(AppState.RESULTS);
      }
  };

  const handleSocialLogin = async (provider: 'kakao' | 'naver' | 'google' | 'apple') => {
    if (provider === 'kakao') {
      // 실제 Supabase 카카오 로그인 — 성공하면 카카오 로그인 페이지로 리다이렉트되고,
      // 돌아온 뒤 상태 동기화는 onAuthStateChange 리스너가 처리함
      const { error } = await signInWithKakao();
      if (error) alert(`카카오 로그인 연결에 실패했어요: ${error}`);
      return;
    }
    if (provider === 'naver') {
      // 실제 Supabase 네이버 로그인 (커스텀 OIDC 프로바이더) — 카카오와 동일한 방식
      const { error } = await signInWithNaver();
      if (error) alert(`네이버 로그인 연결에 실패했어요: ${error}`);
      return;
    }
    if (provider === 'google') {
      // 실제 Supabase 구글 로그인 — 공식 지원 프로바이더라 카카오와 동일한 방식으로 연동
      const { error } = await signInWithGoogle();
      if (error) alert(`구글 로그인 연결에 실패했어요: ${error}`);
      return;
    }
    if (provider === 'apple') {
      // 실제 Supabase 애플 로그인 — 카카오/구글과 동일한 방식으로 연동
      const { error } = await signInWithApple();
      if (error) alert(`애플 로그인 연결에 실패했어요: ${error}`);
      return;
    }
  };

  const requireLogin = (action: () => void) => {
    if (isLoggedIn) action();
    else setShowLoginPrompt(true);
  };

  // 네이티브 앱은 WebView라 window.open('_blank')가 막히고 상대경로도 앱 번들을 가리킴 —
  // 실제 웹사이트 주소를 기기 브라우저(앱 내 브라우저)로 열어야 함
  const openLegalPage = (path: '/privacy' | '/terms') => {
    if (Capacitor.isNativePlatform()) {
      Browser.open({ url: `https://jjinmakcha.com${path}` }).catch(() => {});
    } else {
      window.open(path, '_blank', 'noopener,noreferrer');
    }
  };

  const handleDeleteAccount = async () => {
    // 서버에서 즐겨찾기·절약 기록·알림 데이터와 계정 자체를 삭제 — 실패하면 화면을 그대로 두고 안내
    const { error } = await deleteAccountOnServer();
    if (error) {
      alert('탈퇴 처리에 실패했어요. 잠시 후 다시 시도해주세요.');
      return;
    }
    setFavorites([]);
    setMonthlySavings(0);
    setTotalSavings(0);
    setIsLoggedIn(false);
    setLoginProvider('');
    setNickname('프로 막차러');
    setProfileImage('');
    setEmergencyPhone('010-xxxx-xxxx');
    setShowDeleteAccountConfirm(false);
    setActiveTab('SEARCH');
    ensureAnonymousSession().catch(() => {});
  };

  // 우티(UT)는 최근 "Uber Taxi"로 브랜드 통합됨 — 우버 자체 스킴/앱 재사용
  const TAXI_APP_CONFIG: Record<'kakao' | 'ut', { scheme: string; iosAppId: string; androidPackage: string }> = {
    kakao: { scheme: 'kakaot://', iosAppId: '981110422', androidPackage: 'com.kakao.taxi' },
    ut:    { scheme: 'uber://', iosAppId: '368677368', androidPackage: 'com.ubercab' },
  };

  // 앱이 설치돼있으면 스킴으로 바로 열고, 일정 시간 안에 화면 전환(앱 실행)이 감지 안 되면
  // 스토어 페이지로 폴백 — 커스텀 스킴은 공식 문서가 없어 실제 기기 테스트로 확인 필요
  const openTaxiApp = (app: 'kakao' | 'ut') => {
      track('taxi');
      setShowTaxiSelector(false);
      const { scheme, iosAppId, androidPackage } = TAXI_APP_CONFIG[app];
      const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
      const storeUrl = isIOS
        ? `https://apps.apple.com/kr/app/id${iosAppId}`
        : `https://play.google.com/store/apps/details?id=${androidPackage}`;

      let appOpened = false;
      const onHide = () => { appOpened = true; };
      document.addEventListener('visibilitychange', onHide, { once: true });

      window.location.href = scheme;

      setTimeout(() => {
        document.removeEventListener('visibilitychange', onHide);
        if (!appOpened) window.location.href = storeUrl;
      }, 1500);
  };

  const handleStartCommute = async () => {
      if (!selectedRoute) return;
      // 백그라운드 알림(안드로이드 포그라운드 서비스)이 뜨려면 알림 권한이 필요한데,
      // 지금까지는 "몇 분 후 알림받기"를 눌러야만 요청됐음 — 귀가하기를 눌러도
      // 알림 권한을 안 물어봐서 권한이 없는 채로 조용히 실패하던 문제
      registerForPush();
      const { logged } = await logSavings(startLoc, endLoc, selectedRoute.savedAmount);
      if (logged) {
          const updatedMonthly = await getMonthlySavings();
          setMonthlySavings(updatedMonthly);
          setTotalSavings(prev => prev + selectedRoute.savedAmount);
      }
      setSavingsToast({ amount: selectedRoute.savedAmount, duplicate: !logged });
      setTimeout(() => setSavingsToast(null), 3000);
      setCommutingRoute(selectedRoute);
      setCommutingCollapsed(false);
      setIsCommuting(true);
  };

  const handleEndCommute = () => {
      setIsCommuting(false);
      setCommutingRoute(null);
      setCommutingCollapsed(false);
  };

  const handleReturnToCommute = () => {
      if (!commutingRoute) return;
      setSelectedRoute(commutingRoute);
      setActiveTab('SEARCH');
      setAppState(AppState.DETAILS);
  };

  // 귀가 중 카운트다운을 앱이 백그라운드/잠금화면에 있어도(안드로이드) 상단 알림 카드로 계속
  // 보여줌 — 실시간 지하철 폴링 등은 화면에 떠있는 RouteCardCountdown이 이미 하고 있어서
  // 중복 구현하지 않고, 그 컴포넌트의 onUpdate 콜백으로 최종 계산 결과만 받아 알림에 반영함
  useEffect(() => {
      if (!isCommuting || !commutingRoute) {
          if (commuteNotifStarted.current) {
              stopCommuteNotification();
              commuteNotifStarted.current = false;
          }
          return;
      }
      startCommuteNotification({
          routeName: commutingRoute.name,
          urgent: false,
          leaveLabel: '경로 확인 중...',
          comment: '',
          transitValue: '',
          departureClock: '--:--',
          walkText: '',
          countdownText: '',
      });
      commuteNotifStarted.current = true;
  }, [isCommuting, commutingRoute]);

  // RouteCardCountdown이 5초마다 갱신되는 걸 그대로 다 알림에 반영하면 너무 잦아서 15초로 스로틀
  const lastCommuteNotifAt = useRef(0);
  const handleCommuteCountdownUpdate = useCallback((state: CommuteCountdownState) => {
      if (!commutingRoute) return;
      const now = Date.now();
      if (now - lastCommuteNotifAt.current < 15000) return;
      lastCommuteNotifAt.current = now;
      updateCommuteNotification({
          routeName: commutingRoute.name,
          urgent: state.urgent,
          leaveLabel: state.leaveInMins === null
              ? '경로 확인 중...'
              : state.urgent ? '지금 출발!' : `출발까지 ${state.leaveInMins}분 남음`,
          comment: state.comment,
          transitValue: `${state.transitIcon} ${state.transitName}`,
          departureClock: state.departureClock || '--:--',
          walkText: state.walkMinutes > 0 ? `${state.walkMinutes}분` : '바로',
          countdownText: state.leaveInMins !== null && state.leaveInMins <= 0
              ? '지금 출발!'
              : `${state.mins}분 ${String(state.secs).padStart(2, '0')}초`,
          targetEpochMs: state.leaveInMins !== null && state.leaveInMins > 0
              ? now + (state.mins * 60 + state.secs) * 1000
              : 0,
      });
  }, [commutingRoute]);

  const handleShareRoute = async () => {
      if (!selectedRoute) return;
      const [h, m] = selectedRoute.departureTime.split(':').map(Number);
      const arrDate = new Date(0, 0, 0, h, m + selectedRoute.totalDuration);
      const arrivalTime = `${String(arrDate.getHours()).padStart(2, '0')}:${String(arrDate.getMinutes()).padStart(2, '0')}`;

      const snapshot: SharedRouteSnapshot = {
          s: startLoc,
          e: endLoc,
          dep: selectedRoute.departureTime,
          arr: arrivalTime,
          dur: selectedRoute.totalDuration,
          cost: selectedRoute.hybridTotalCost,
          saved: selectedRoute.savedAmount,
          segs: selectedRoute.segments.map(seg => ({ t: seg.type, i: seg.instruction, d: seg.durationMinutes })),
      };
      // 네이티브 앱은 origin이 capacitor://localhost라 실제 웹사이트 주소로 고정해야 함
      const origin = Capacitor.isNativePlatform() ? 'https://jjinmakcha.com' : window.location.origin;
      // 짧은 링크로 서버에 저장 — 실패하면(네트워크 오류 등) 예전 방식(경로 전체를 URL에 직접 인코딩)으로 폴백
      const sharedId = await createSharedRoute(snapshot);
      const shareUrl = sharedId ? `${origin}/s/${sharedId}` : `${origin}/?shared=${encodeSharedRoute(snapshot)}`;
      const title = `${startLoc} → ${endLoc}, 찐막차로 ${selectedRoute.savedAmount.toLocaleString()}원 절약!`;
      const description = `${selectedRoute.totalDuration}분 · ${selectedRoute.hybridTotalCost.toLocaleString()}원 — 택시비 아껴서 3차 가자 🍻`;

      // 카카오 JS SDK의 카카오톡 공유는 웹뷰 안에서 kakaolink:// 스킴으로 바로 넘어가려 하는데,
      // 이게 로그인 때와 같은 이유로 네이티브 웹뷰 안에서는 불안정함(공유가 그냥 조용히 안 됨) —
      // 네이티브 앱에서는 OS 기본 공유창(카카오톡/문자/에어드롭 등 선택 가능)을 대신 씀
      if (Capacitor.isNativePlatform()) {
          try {
              // title/text를 같이 보내면 카카오톡이 "설명 문구 + URL"을 한 메시지로 합쳐서 보내는데,
              // 이러면 메시지가 URL 단독이 아니라서 링크 미리보기 카드를 안 만들어줌(실기기로 확인).
              // URL만 단독으로 보내면 카카오톡이 직접 크롤링해서 카드를 만듦 — 설명은 og:description으로 대신함
              await Share.share({ url: shareUrl, dialogTitle: '경로 공유하기' });
          } catch {
              // 사용자가 공유 시트를 취소한 경우도 여기로 오므로 별도 알림 없음
          }
          return;
      }

      const Kakao = (window as any).Kakao;
      if (!Kakao || !Kakao.isInitialized()) {
          alert('공유 기능을 불러오지 못했어요. 잠시 후 다시 시도해주세요 🙏');
          return;
      }
      Kakao.Share.sendDefault({
          objectType: 'feed',
          content: {
              title,
              description,
              imageUrl: `${origin}/icons/icon-512.png`,
              link: { mobileWebUrl: shareUrl, webUrl: shareUrl },
          },
          buttons: [
              { title: '경로 확인하기', link: { mobileWebUrl: shareUrl, webUrl: shareUrl } },
          ],
      });
  };

  const homeFavorite = favorites.find(f => f.kind === 'HOME');

  const handleGoHome = () => {
      if (homeFavorite) {
          setEndLoc(homeFavorite.address);
          if (homeFavorite.lat != null && homeFavorite.lon != null) {
              setCachedCoordinates(homeFavorite.address, { lat: homeFavorite.lat, lon: homeFavorite.lon });
          }
          setActiveTab('SEARCH');
      } else if (!loginProvider) {
          // 집 주소 등록은 마이페이지 안에서 이뤄지는데, 마이페이지 자체가
          // 로그인이 필요해서 미리 로그인부터 유도 (안 그러면 로그인 안내 화면만 보임)
          setShowLoginOverlay(true);
      } else {
          setActiveTab('MY_PAGE');
          setShowFavoritesSheet(true);
          setFavoriteForm('new');
          setFavoriteFormLabel('집');
          setFavoriteFormAddress('');
          setFavoriteFormKind('HOME');
      }
  };

  const saveEmergencyPhone = () => {
      setEmergencyPhone(tempPhone);
      setIsEditingPhone(false);
  };

  const openFavoriteForm = (target: Favorite | 'new') => {
      setFavoriteForm(target);
      if (target === 'new') {
          setFavoriteFormLabel('');
          setFavoriteFormAddress('');
          setFavoriteFormKind('CUSTOM');
      } else {
          setFavoriteFormLabel(target.label);
          setFavoriteFormAddress(target.address);
          setFavoriteFormKind(target.kind);
      }
  };

  const saveFavoriteForm = async () => {
      if (!favoriteFormLabel.trim() || !favoriteFormAddress.trim()) return;

      if (favoriteForm === 'new') {
          // HOME/WORK는 유저당 1개 제한 — 이미 있으면 새로 추가하지 않고 기존 걸 수정
          const existing = favoriteFormKind !== 'CUSTOM'
              ? favorites.find(f => f.kind === favoriteFormKind)
              : undefined;
          if (existing) {
              const updated = await updateFavorite(existing.id, { label: favoriteFormLabel, address: favoriteFormAddress });
              if (updated) setFavorites(prev => prev.map(f => f.id === updated.id ? updated : f));
          } else {
              const created = await addFavorite({ label: favoriteFormLabel, address: favoriteFormAddress, kind: favoriteFormKind });
              if (created) setFavorites(prev => [...prev, created]);
          }
      } else if (favoriteForm) {
          const updated = await updateFavorite(favoriteForm.id, { label: favoriteFormLabel, address: favoriteFormAddress });
          if (updated) setFavorites(prev => prev.map(f => f.id === updated.id ? updated : f));
      }
      setFavoriteForm(null);
  };

  const removeFavorite = async (id: string) => {
      const ok = await deleteFavorite(id);
      if (ok) setFavorites(prev => prev.filter(f => f.id !== id));
  };

  const loadHistory = async (reset: boolean) => {
      const offset = reset ? 0 : historyOffset;
      setHistoryLoading(true);
      const { items, hasMore } = await getUsageHistory(HISTORY_PAGE_SIZE, offset);
      setHistoryItems(prev => reset ? items : [...prev, ...items]);
      setHistoryHasMore(hasMore);
      setHistoryOffset(offset + items.length);
      setHistoryLoading(false);
  };

  const saveNickname = () => {
      if (tempNickname.trim()) setNickname(tempNickname);
      if (tempProfileImage) setProfileImage(tempProfileImage);
      setIsEditingProfile(false);
  };

  const toggleNotifications = async () => {
      if (!notificationsEnabled) {
          if (!('Notification' in window)) {
              setNotificationsEnabled(true);
              return;
          }
          if (Notification.permission === 'granted') {
              setNotificationsEnabled(true);
          } else if (Notification.permission === 'denied') {
              alert('브라우저 알림이 차단되어 있어요. 브라우저 주소창 왼쪽 🔒 아이콘을 눌러 알림을 허용해주세요.');
          } else {
              const permission = await Notification.requestPermission();
              if (permission === 'granted') {
                  setNotificationsEnabled(true);
                  // 안드로이드 크롬 등 서비스워커가 떠 있는 페이지에서는 new Notification()을
                  // 막고 ServiceWorkerRegistration.showNotification()을 강제함(Sentry에서
                  // "Illegal constructor" 에러로 확인됨) — 등록된 SW가 있으면 그쪽으로,
                  // 없으면(SW 미지원/미등록) 예전 방식으로 폴백. 환영 메시지일 뿐이라 실패해도 조용히 무시
                  const notifOptions = {
                      body: '막차 알림이 켜졌어요! 막차 놓치지 않게 알려드릴게요.',
                      icon: '/favicon.ico',
                      tag: 'jjinmakcha-welcome',
                  };
                  try {
                      const reg = await navigator.serviceWorker?.getRegistration();
                      if (reg) await reg.showNotification('찐막차 알림 🚌', notifOptions);
                      else new Notification('찐막차 알림 🚌', notifOptions);
                  } catch { /* 환영 알림 실패는 핵심 기능이 아니므로 무시 */ }
              } else {
                  alert('알림 권한을 허용해야 알림을 받을 수 있어요.');
              }
          }
      } else {
          setNotificationsEnabled(false);
      }
  };

  // --- Views ---

  // Splash Screen Render
  if (showSplash) {
      return (
          <div className="max-w-md mx-auto h-screen bg-brandBlue flex flex-col items-center justify-center text-white relative overflow-hidden shadow-2xl">
              {/* Background Decoration */}
              <div className="absolute top-[-20%] left-[-20%] w-[500px] h-[500px] bg-white/10 rounded-full blur-[100px] animate-pulse"></div>
              <div className="absolute bottom-[-20%] right-[-20%] w-[400px] h-[400px] bg-brandPink/30 rounded-full blur-[80px]"></div>

              <div className="text-center z-10 p-6 flex flex-col items-center">
                  <div className="w-32 h-32 flex items-center justify-center mb-8 animate-bounce">
                      <img src="/icons/icon-512.png" alt="찐막차" className="w-full h-full drop-shadow-2xl" />
                  </div>
                  
                  <h1 className="text-6xl font-black mb-6 tracking-tighter drop-shadow-md">
                      찐<span className="text-brandYellow">막차</span>
                  </h1>
                  
                  <div className="bg-white/20 backdrop-blur-md px-6 py-3 rounded-2xl border border-white/30 shadow-lg">
                      <p className="text-lg font-bold animate-pulse leading-relaxed">
                          "{splashMessage}"
                      </p>
                  </div>

                  <div className="mt-12 flex flex-col items-center gap-2 opacity-70">
                      <div className="w-8 h-8 border-4 border-white border-t-transparent rounded-full animate-spin"></div>
                      <span className="text-xs font-bold">막차 시간표 로딩중...</span>
                  </div>
              </div>
          </div>
      );
  }

  const renderHome = () => (
    <div className="flex flex-col h-full px-6 pt-6 pb-6 bg-gradient-to-b from-blue-50 to-white overflow-y-auto">
      {/* 우측 상단 프로필 버튼 */}
      <div className="flex justify-end mb-2">
          <button
              onClick={() => { if (loginProvider) setActiveTab('MY_PAGE'); else setShowLoginOverlay(true); }}
              className="w-10 h-10 rounded-full bg-white border-2 border-gray-100 shadow-sm flex items-center justify-center overflow-hidden hover:scale-105 transition-transform active:scale-95"
          >
              {profileImage
                  ? <img src={profileImage} className="w-full h-full object-cover" alt="프로필" />
                  : <User size={20} className="text-gray-400" />}
          </button>
      </div>

      <div className="flex-1 flex flex-col justify-center items-center space-y-8 mt-4">
        <div className="text-center space-y-4">
            <div className="flex justify-center mb-6">
                <div className="relative w-36 h-36 animate-float">
                     <div className="absolute inset-0 bg-brandBlue/30 rounded-full blur-2xl"></div>
                     <img src="/icons/icon-512.png" alt="찐막차" className="relative w-full h-full drop-shadow-2xl" />
                     <div className="absolute top-0 right-0 bg-brandPink text-white text-xs font-bold px-3 py-1 rounded-full shadow-lg transform rotate-12">
                         막차 구조대
                     </div>
                </div>
            </div>
          <h1 className="text-5xl font-black tracking-tight text-gray-800 drop-shadow-sm">
            찐<span className="text-brandBlue">막차</span>
          </h1>
          <p className="text-gray-500 font-medium text-lg bg-white px-5 py-2 rounded-full inline-block shadow-sm border border-gray-100">
            택시비 아껴서 <span className="text-brandPink font-bold">3차</span> 가자! 🍻
          </p>
        </div>

        <div className="w-full space-y-5 bg-white p-8 rounded-[2rem] border border-gray-100 shadow-xl">
          <div className="space-y-2">
            <label className="text-lg font-bold text-gray-700 ml-2 flex items-center gap-1">
                📍 출발지
            </label>
            <PlaceSearchInput
                value={startLoc}
                onChange={setStartLoc}
                placeholder="지금 있는 곳 검색 (상호명, 건물명…)"
                focusBorderClass="focus:border-brandBlue"
                onGps={() => requireLogin(handleUseCurrentLocation)}
            />
          </div>

          <div className="space-y-2">
            <label className="text-lg font-bold text-gray-700 ml-2 flex items-center gap-1">
                🏁 도착지
            </label>
            <PlaceSearchInput
                value={endLoc}
                onChange={setEndLoc}
                placeholder="어디로 갈까? (집, 역명…)"
                focusBorderClass="focus:border-brandMint"
            />
          </div>

          <div className="pt-2">
             {!homeFavorite && (
               <button
                  onClick={() => requireLogin(handleGoHome)}
                  className="w-full py-3 rounded-2xl text-sm mb-4 border-2 border-dashed transition-all font-bold flex items-center justify-center gap-2 bg-gray-50 hover:bg-gray-100 border-gray-200 text-gray-500"
               >
                  <Home size={16} />
                  우리 집 등록하고 편하게 가기!
               </button>
             )}

            {favorites.length > 0 && (
              <div className="flex gap-2 overflow-x-auto pb-1 mb-4 -mt-2">
                {favorites.map(fav => (
                  <button
                    key={fav.id}
                    onClick={() => requireLogin(() => {
                      setEndLoc(fav.address);
                      if (fav.lat != null && fav.lon != null) {
                        setCachedCoordinates(fav.address, { lat: fav.lat, lon: fav.lon });
                      }
                    })}
                    className={`shrink-0 flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold border active:scale-95 transition-all ${
                      fav.kind === 'HOME' ? 'bg-blue-50 text-brandBlue border-blue-100' : 'bg-amber-50 text-amber-600 border-amber-100'
                    }`}
                  >
                    {fav.kind === 'HOME' ? <Home size={12} /> : <Star size={12} />}
                    {fav.label}
                  </button>
                ))}
              </div>
            )}

            <button
                onClick={() => requireLogin(handleSearch)}
                disabled={isLoading}
                className="w-full bg-brandBlue text-white font-black text-xl py-5 rounded-2xl shadow-lg shadow-blue-200 hover:scale-[1.02] active:scale-95 transition-all flex items-center justify-center space-x-3 group"
            >
                {isLoading ? (
                    <span className="animate-pulse">머리 굴리는 중... 🧠</span>
                ) : (
                    <>
                        <span>경로 찾기</span>
                        <Search className="w-6 h-6 group-hover:rotate-12 transition-transform" />
                    </>
                )}
            </button>
          </div>
          {error && <p className="text-brandPink text-center text-sm font-bold animate-bounce whitespace-pre-line">{error}</p>}
        </div>
      </div>

      {postcodeTarget && postcodeTarget !== 'home' && (
        <div className="absolute inset-0 z-[70] bg-black/60 flex items-center justify-center p-4 backdrop-blur-md">
            <div className="bg-white w-full max-w-md rounded-2xl overflow-hidden shadow-2xl relative">
                <div className="flex justify-between items-center p-4 border-b">
                    <h3 className="font-bold text-lg">주소 검색</h3>
                    <button onClick={() => setPostcodeTarget(null)} className="p-1 hover:bg-gray-100 rounded-full">
                        <X size={20} />
                    </button>
                </div>
                <div className="h-[400px] overflow-y-auto">
                    <DaumPostcode 
                        onComplete={(data) => {
                            if (postcodeTarget === 'start') setStartLoc(data.address);
                            if (postcodeTarget === 'end') setEndLoc(data.address);
                            if (postcodeTarget === 'favorite') setFavoriteFormAddress(data.address);
                            setPostcodeTarget(null);
                        }}
                        autoClose={false}
                    />
                </div>
            </div>
        </div>
      )}
    </div>
  );

  const renderOpenNow = () => {
      // Filter & Sort Logic
      let displayPlaces = nearbyPlaces.length > 0 ? nearbyPlaces : [];
      
      // Filter
      if (placeCategory !== 'ALL') {
          displayPlaces = displayPlaces.filter(p => {
              if (placeCategory === 'PUB') return ['술집', '포차', '이자카야', '맥주', 'Pub'].some(k => p.type.includes(k) || p.name.includes(k));
              if (placeCategory === 'FOOD') return ['국밥', '식당', '한식', '음식'].some(k => p.type.includes(k) || p.name.includes(k));
              if (placeCategory === 'CAFE') return ['카페', '커피', 'Cafe'].some(k => p.type.includes(k) || p.name.includes(k));
              return true;
          });
      }

      // Sort
      displayPlaces.sort((a, b) => {
          if (placeSort === 'DISTANCE') {
              return parseDistance(a.distance) - parseDistance(b.distance);
          } else if (placeSort === 'RATING') {
              return parseFloat(b.rating) - parseFloat(a.rating);
          }
          return 0; // Default (Recommended order from array)
      });

      return (
        <div className="flex flex-col h-full bg-gray-50">
            <header className="px-6 py-5 sticky top-0 z-20 bg-white/90 backdrop-blur-md shadow-sm">
                <div className="flex items-center justify-between mb-4">
                    <h2 className="text-2xl font-black text-gray-800">지금 영업중 🌙</h2>
                    <div className="bg-gray-100 px-3 py-1 rounded-full text-xs text-gray-500 font-bold flex items-center gap-1">
                        <MapPin size={12} />
                        {startLoc || "현재 위치"} 근처
                    </div>
                </div>

                {/* Filters Row */}
                <div className="flex flex-col gap-3">
                    {/* Categories */}
                    <div className="flex gap-2 overflow-x-auto hide-scrollbar pb-1">
                        {[
                            { id: 'ALL', label: '전체', icon: null },
                            { id: 'PUB', label: '술집/포차', icon: <Wine size={12}/> },
                            { id: 'FOOD', label: '해장/식사', icon: <Utensils size={12}/> },
                            { id: 'CAFE', label: '카페', icon: <Coffee size={12}/> },
                        ].map((cat) => (
                            <button
                                key={cat.id}
                                onClick={() => setPlaceCategory(cat.id as PlaceCategory)}
                                className={`flex items-center gap-1 px-4 py-2 rounded-full text-sm font-bold whitespace-nowrap transition-all active:scale-95
                                    ${placeCategory === cat.id 
                                        ? 'bg-brandBlue text-white shadow-md shadow-blue-200' 
                                        : 'bg-white text-gray-500 border border-gray-200'}`}
                            >
                                {cat.icon}
                                {cat.label}
                            </button>
                        ))}
                    </div>

                    {/* Sort Options */}
                    <div className="flex justify-end gap-3 text-xs font-bold text-gray-400">
                        <button onClick={() => setPlaceSort('RECOMMEND')} className={placeSort === 'RECOMMEND' ? 'text-brandBlue' : 'hover:text-gray-600'}>추천순</button>
                        <div className="w-[1px] bg-gray-200 h-3 my-auto"></div>
                        <button onClick={() => setPlaceSort('DISTANCE')} className={placeSort === 'DISTANCE' ? 'text-brandBlue' : 'hover:text-gray-600'}>거리순</button>
                        <div className="w-[1px] bg-gray-200 h-3 my-auto"></div>
                        <button onClick={() => setPlaceSort('RATING')} className={placeSort === 'RATING' ? 'text-brandBlue' : 'hover:text-gray-600'}>별점순</button>
                    </div>
                </div>
            </header>

            <div className="flex-1 overflow-y-auto p-6 space-y-6">
                {isPlacesLoading ? (
                    <div className="flex flex-col items-center justify-center h-64 space-y-4">
                        <div className="w-12 h-12 border-4 border-gray-200 border-t-brandPink rounded-full animate-spin"></div>
                        <p className="text-gray-400 font-bold animate-pulse">핫한 곳 찾는 중... 👀</p>
                    </div>
                ) : displayPlaces.length > 0 ? (
                    displayPlaces.map((place) => (
                        <div 
                            key={place.id}
                            onClick={() => { setSelectedPlace(place); }}
                            className="bg-white rounded-[2rem] overflow-hidden border border-gray-100 active:scale-[0.98] transition-all cursor-pointer shadow-lg hover:shadow-xl group"
                        >
                            <div className="h-44 w-full relative bg-gray-200">
                            <img 
                                src={getSmartPlaceImage(place)} 
                                alt={place.name}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700"
                                loading="lazy"
                            />
                            <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent"></div>
                            
                            <div className="absolute top-4 left-4 bg-black/50 backdrop-blur-sm text-white px-2 py-1 rounded-lg text-xs font-bold flex items-center gap-1">
                                <Navigation size={10} className="text-brandMint" />
                                {place.distance}
                            </div>

                            <div className="absolute top-4 right-4 bg-white/90 backdrop-blur-sm text-gray-800 px-3 py-1 rounded-full text-xs font-black shadow-lg">
                                {place.closingTime ? `${place.closingTime} 마감` : '🌙 심야영업'}
                            </div>

                            <div className="absolute bottom-4 left-4 text-white right-4">
                                <div className="flex items-center gap-2 mb-1">
                                    <span className="bg-brandPink text-white text-[10px] font-black px-2 py-0.5 rounded-full shadow-sm">{place.type}</span>
                                    {place.rating && (
                                        <span className="flex items-center text-yellow-400 text-xs font-bold gap-0.5 drop-shadow-md"><Star size={10} fill="currentColor"/> {place.rating}</span>
                                    )}
                                </div>
                                <h3 className="text-xl font-black shadow-black drop-shadow-md truncate">{place.name}</h3>
                            </div>
                            </div>

                            <div className="p-5">
                            {place.representativeMenu && (
                                <div className="flex items-center gap-2 mb-3 bg-gray-50 p-2 rounded-xl">
                                    <Utensils size={14} className="text-gray-400" />
                                    <p className="text-gray-600 text-xs font-bold truncate">대표: <span className="text-gray-800">{place.representativeMenu}</span></p>
                                </div>
                            )}
                            <p className="text-gray-500 text-sm mb-3 line-clamp-2 font-medium leading-relaxed">{place.description}</p>
                            <div className="flex flex-wrap gap-2">
                                {place.tags.map((tag, i) => (
                                    <span key={i} className="text-[10px] font-bold text-brandBlue bg-blue-50 px-2 py-1 rounded-lg">
                                        {tag}
                                    </span>
                                ))}
                            </div>
                            </div>
                        </div>
                    ))
                ) : (
                    <div className="text-center py-20 text-gray-400">
                        <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-4">
                            <Search size={24} className="text-gray-300"/>
                        </div>
                        <p>해당하는 장소가 없어요. 😢</p>
                        {nearbyPlaces.length === 0 && (
                            <button onClick={handleFetchPlacesTab} className="mt-4 text-brandPink font-bold underline">다시 시도하기</button>
                        )}
                    </div>
                )}
            </div>
            
            {selectedPlace && (
                <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 backdrop-blur-md">
                    <div className="bg-white text-gray-800 w-full max-w-sm rounded-[2.5rem] overflow-hidden relative shadow-2xl animate-float flex flex-col max-h-[80vh]">
                        
                        <div className="relative h-48 shrink-0">
                            <img 
                                src={getSmartPlaceImage(selectedPlace)} 
                                className="w-full h-full object-cover"
                                alt="Header"
                            />
                            <button 
                                onClick={() => setSelectedPlace(null)}
                                className="absolute top-4 right-4 p-2 bg-white/80 backdrop-blur-sm rounded-full text-gray-800 hover:bg-white transition-colors shadow-lg"
                            >
                                <X size={20} />
                            </button>
                        </div>

                        <div className="p-6 overflow-y-auto">
                            <div className="mb-6">
                                <div className="flex items-center gap-2 mb-2">
                                        <span className="bg-brandPink text-white text-xs font-black px-3 py-1 rounded-full">{selectedPlace.type}</span>
                                        {selectedPlace.rating && (
                                            <div className="flex items-center gap-1 text-yellow-500 font-bold bg-yellow-50 px-2 py-1 rounded-lg">
                                                <Star size={14} fill="currentColor"/>
                                                <span className="text-sm">{selectedPlace.rating}</span>
                                            </div>
                                        )}
                                </div>
                                <h2 className="text-3xl font-black text-gray-800 leading-tight">{selectedPlace.name}</h2>
                            </div>

                            <div className="space-y-5 mb-8">
                                <div className="flex items-start gap-4">
                                    <div className="p-3 bg-gray-50 rounded-2xl text-brandBlue">
                                        <MapPin size={20} />
                                    </div>
                                    <div>
                                        <p className="text-xs text-gray-400 font-bold mb-1">위치 ({selectedPlace.distance})</p>
                                        <p className="text-gray-700 font-bold leading-snug">{selectedPlace.address}</p>
                                    </div>
                                </div>
                                
                                <div className="flex items-start gap-4">
                                    <div className="p-3 bg-gray-50 rounded-2xl text-brandPink">
                                        <Clock size={20} />
                                    </div>
                                    <div>
                                        <p className="text-xs text-gray-400 font-bold mb-1">영업 시간</p>
                                        <p className="text-gray-700 font-bold">
                                            {selectedPlace.closingTime ? `${selectedPlace.closingTime}까지 영업` : '심야 영업 검색 결과 (정확한 시간은 매장에 확인해주세요)'}
                                        </p>
                                    </div>
                                </div>
                                
                                {selectedPlace.representativeMenu && (
                                    <div className="flex items-start gap-4">
                                        <div className="p-3 bg-gray-50 rounded-2xl text-brandPurple">
                                            <Utensils size={20} />
                                        </div>
                                        <div>
                                            <p className="text-xs text-gray-400 font-bold mb-1">대표 메뉴</p>
                                            <p className="text-gray-700 font-bold">{selectedPlace.representativeMenu}</p>
                                        </div>
                                    </div>
                                )}

                                <div className="bg-blue-50 p-5 rounded-3xl border border-blue-100">
                                    <p className="text-brandBlue font-medium leading-relaxed">"{selectedPlace.description}"</p>
                                </div>
                            </div>

                            <button className="w-full bg-brandBlue text-white font-black py-4 rounded-2xl shadow-lg shadow-blue-200 hover:scale-[1.02] transition-transform flex items-center justify-center gap-2 text-lg">
                                <Navigation size={22} />
                                길찾기
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
      );
  }

  const renderHistory = () => (
      <div className="flex flex-col h-full bg-gray-50">
          <header className="px-6 py-5 flex items-center bg-white sticky top-0 z-20 shadow-sm">
              <h2 className="text-2xl font-black text-gray-800">이용 / 알림 🔔</h2>
          </header>

          <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {historyData.map((item, index) => (
                  <div 
                      key={index} 
                      onClick={() => item.type === 'alert' && setSelectedNotice(item)}
                      className={`bg-white p-5 rounded-2xl shadow-sm border border-gray-100 flex items-start gap-4 ${item.type === 'alert' ? 'cursor-pointer hover:bg-gray-50 active:scale-[0.98] transition-all' : ''}`}
                  >
                      <div className={`w-12 h-12 rounded-full flex items-center justify-center shrink-0 ${item.type === 'alert' ? 'bg-red-50 text-brandPink' : 'bg-blue-50 text-brandBlue'}`}>
                          {item.type === 'alert' ? <Bell size={20} /> : <div className="text-xl">{item.icon}</div>}
                      </div>
                      <div className="flex-1">
                          {item.type === 'alert' ? (
                              <>
                                  <div className="flex justify-between items-start mb-1">
                                      <p className="font-bold text-gray-800">{item.title}</p>
                                      <span className="text-xs text-gray-400 font-medium">{item.date}</span>
                                  </div>
                                  <p className="text-sm text-gray-500">{item.desc}</p>
                              </>
                          ) : (
                              <>
                                  <div className="flex justify-between items-start mb-1">
                                      <p className="font-bold text-gray-800">{item.route}</p>
                                      <span className="text-xs text-gray-400 font-medium">{item.date}</span>
                                  </div>
                                  <div className="flex items-center gap-2 mt-2">
                                      <span className="text-xs font-bold bg-gray-100 text-gray-500 px-2 py-1 rounded-md">결제 {item.cost}</span>
                                      <span className="text-xs font-bold bg-brandMint/10 text-brandMint px-2 py-1 rounded-md">절약 {item.saved}</span>
                                  </div>
                              </>
                          )}
                      </div>
                  </div>
              ))}
              
              <div className="text-center mt-8">
                  <p className="text-gray-400 text-sm">최근 3개월 내역만 표시됩니다.</p>
              </div>
          </div>

          {/* Notice Detail Modal */}
          {selectedNotice && (
              <div className="absolute inset-0 z-50 bg-white flex flex-col animate-in slide-in-from-right-full duration-300">
                  <header className="px-6 py-5 flex items-center border-b border-gray-100 bg-white sticky top-0">
                      <button onClick={() => setSelectedNotice(null)} className="p-2 -ml-2 text-gray-500 hover:bg-gray-100 rounded-full transition-colors">
                          <ChevronLeft size={24} />
                      </button>
                      <h2 className="text-xl font-black text-gray-800 ml-2">공지사항</h2>
                  </header>
                  <div className="flex-1 overflow-y-auto p-6">
                      <div className="mb-6">
                          <div className="flex items-center gap-2 mb-3">
                              <span className="bg-brandPink/10 text-brandPink text-xs font-bold px-2 py-1 rounded-md">알림</span>
                              <span className="text-sm text-gray-400 font-medium">{selectedNotice.date}</span>
                          </div>
                          <h1 className="text-2xl font-black text-gray-800 leading-tight mb-2">{selectedNotice.title}</h1>
                      </div>
                      <div className="w-full h-[1px] bg-gray-100 mb-6"></div>
                      <div className="prose prose-sm text-gray-600 leading-relaxed whitespace-pre-wrap">
                          {selectedNotice.content}
                      </div>
                  </div>
              </div>
          )}
      </div>
  );

  const renderMyPage = () => {
    const levelInfo = getLevel(totalSavings);
    const levelProgressPct = levelInfo.nextThreshold
        ? Math.min(100, Math.round(((totalSavings - levelInfo.currentThreshold) / (levelInfo.nextThreshold - levelInfo.currentThreshold)) * 100))
        : 100;
    const amountToNextLevel = levelInfo.nextThreshold ? levelInfo.nextThreshold - totalSavings : 0;

    return (
    <div className="flex flex-col h-full bg-gray-50 pb-6 relative">
        {/* Header */}
        <header className="px-5 py-4 bg-white sticky top-0 z-20 shadow-sm flex items-center gap-2">
            <button onClick={() => setActiveTab('SEARCH')} className="p-2 -ml-2 text-gray-500 hover:bg-gray-100 rounded-full transition-colors">
                <ChevronLeft size={24} />
            </button>
            <h2 className="text-xl font-black text-gray-800">내 정보</h2>
        </header>

        <div className="flex-1 overflow-y-auto">
            {/* Profile Hero */}
            <div className="bg-gradient-to-br from-brandBlue to-blue-500 px-5 py-8 relative overflow-hidden">
                <div className="absolute -top-10 -right-10 w-48 h-48 bg-white/10 rounded-full blur-3xl" />
                <div className="absolute -bottom-10 -left-10 w-32 h-32 bg-brandPink/20 rounded-full blur-2xl" />

                <div className="relative z-10 flex items-center gap-4">
                    <div className="w-16 h-16 rounded-full bg-white/20 border-2 border-white/40 flex items-center justify-center shrink-0 overflow-hidden">
                        {profileImage
                            ? <img src={profileImage} className="w-full h-full object-cover" alt="프로필" />
                            : <User size={32} className="text-white" />}
                    </div>
                    <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-0.5">
                            <h3 className="text-2xl font-black text-white truncate">{nickname}</h3>
                            <span className="text-[10px] bg-brandYellow text-gray-800 font-black px-2 py-0.5 rounded-full shrink-0 shadow-sm">LV. {levelInfo.level}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                            <p className="text-blue-100 text-sm font-medium">{levelInfo.label}</p>
                            {loginProvider && (
                                <span className="text-[10px] bg-white/20 text-white font-bold px-2 py-0.5 rounded-full shrink-0">
                                    {loginProvider} 로그인
                                </span>
                            )}
                        </div>
                    </div>
                    <button
                        onClick={() => { setIsEditingProfile(true); setTempNickname(nickname); setTempProfileImage(''); }}
                        className="p-2.5 bg-white/20 hover:bg-white/30 rounded-full backdrop-blur-md transition-colors shrink-0"
                    >
                        <Edit2 size={15} className="text-white" />
                    </button>
                </div>

                {/* 절약 현황 */}
                <div className="relative z-10 mt-5 bg-black/20 rounded-2xl p-4 border border-white/10 backdrop-blur-sm">
                    <div className="flex justify-between items-end mb-2">
                        <div>
                            <p className="text-blue-100 text-[10px] font-bold mb-0.5">이번 달 절약 금액</p>
                            <p className="text-2xl font-black text-white">{monthlySavings.toLocaleString()}원</p>
                        </div>
                        <div className="text-right">
                            <p className="text-blue-100 text-[10px] font-bold mb-0.5">다음 레벨까지</p>
                            <p className="text-brandYellow font-black text-sm">
                                {levelInfo.nextThreshold ? `${amountToNextLevel.toLocaleString()}원` : '최고 레벨!'}
                            </p>
                        </div>
                    </div>
                    <div className="w-full bg-white/20 h-2 rounded-full overflow-hidden mb-1.5">
                        <div className="bg-brandYellow h-full rounded-full shadow-[0_0_8px_rgba(255,217,61,0.5)] transition-all" style={{ width: `${levelProgressPct}%` }} />
                    </div>
                    <p className="text-blue-100 text-[10px] font-bold flex items-center gap-1">
                        <TrendingUp size={10} /> 목표: {levelInfo.goalFlavor}
                    </p>
                </div>
            </div>

            <div className="p-4 space-y-3">
                {/* 나의 활동 */}
                <div className="bg-white rounded-3xl overflow-hidden border border-gray-100 shadow-sm">
                    <div className="px-5 pt-4 pb-2">
                        <p className="text-[11px] font-black text-gray-400 uppercase tracking-wide">나의 활동</p>
                    </div>

                    {/* 이용 히스토리 */}
                    <button
                        onClick={() => {
                            setShowHistorySheet(true);
                            if (historyItems.length === 0) loadHistory(true);
                        }}
                        className="w-full flex items-center gap-4 px-5 py-4 hover:bg-gray-50 transition-colors active:bg-gray-100"
                    >
                        <div className="w-10 h-10 rounded-2xl bg-blue-50 flex items-center justify-center shrink-0">
                            <Clock size={18} className="text-brandBlue" />
                        </div>
                        <div className="flex-1 text-left min-w-0">
                            <p className="font-bold text-gray-800 text-sm">이용 히스토리</p>
                            <p className="text-xs text-gray-400 truncate mt-0.5">최근 이동 내역 보기</p>
                        </div>
                        <ChevronRight size={16} className="text-gray-300 shrink-0" />
                    </button>
                    <div className="pb-2" />
                </div>

                {/* 나의 설정 */}
                <div className="bg-white rounded-3xl overflow-hidden border border-gray-100 shadow-sm">
                    <div className="px-5 pt-4 pb-2">
                        <p className="text-[11px] font-black text-gray-400 uppercase tracking-wide">나의 설정</p>
                    </div>

                    {/* 즐겨찾기 관리 (우리 집·회사 포함) */}
                    <button
                        onClick={() => setShowFavoritesSheet(true)}
                        className="w-full flex items-center gap-4 px-5 py-4 hover:bg-gray-50 transition-colors active:bg-gray-100"
                    >
                        <div className="w-10 h-10 rounded-2xl bg-amber-50 flex items-center justify-center shrink-0">
                            <Star size={18} className="text-brandYellow" />
                        </div>
                        <div className="flex-1 text-left min-w-0">
                            <p className="font-bold text-gray-800 text-sm">즐겨찾기 관리</p>
                            <p className="text-xs text-gray-400 truncate mt-0.5">
                                {homeFavorite ? homeFavorite.address : favorites.length > 0 ? `${favorites.length}개 저장됨 (집 주소 미등록)` : '집 주소 등록하고 자주 가는 곳도 저장해보세요 ⭐'}
                            </p>
                        </div>
                        <ChevronRight size={16} className="text-gray-300 shrink-0" />
                    </button>

                    <div className="mx-5 h-px bg-gray-50" />

                    {/* 이동 취향 — 검색에서 도보 필터를 따로 안 정했을 때 쓸 기본 성향(3단계 순환) */}
                    <button
                        onClick={() => setWalkPreference(
                            walkPreference === 'BALANCED' ? 'CHEAP' : walkPreference === 'CHEAP' ? 'SHORT' : 'BALANCED'
                        )}
                        className="w-full flex items-center gap-4 px-5 py-4 hover:bg-gray-50 transition-colors active:bg-gray-100"
                    >
                        <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${walkPreference === 'CHEAP' ? 'bg-brandMint/10' : walkPreference === 'SHORT' ? 'bg-purple-50' : 'bg-blue-50'}`}>
                            <Footprints size={18} className={walkPreference === 'CHEAP' ? 'text-brandMint' : walkPreference === 'SHORT' ? 'text-purple-500' : 'text-brandBlue'} />
                        </div>
                        <div className="flex-1 text-left">
                            <p className="font-bold text-gray-800 text-sm">이동 취향</p>
                            <p className="text-xs text-gray-400 mt-0.5">
                                {walkPreference === 'CHEAP' ? '💸 비용 절약형' : walkPreference === 'SHORT' ? '🚶 최소 도보형' : '⚖️ 기본형'}
                            </p>
                        </div>
                        <span className={`text-[10px] font-black px-2.5 py-1 rounded-full shrink-0 ${walkPreference === 'CHEAP' ? 'bg-brandMint/10 text-brandMint' : walkPreference === 'SHORT' ? 'bg-purple-50 text-purple-500' : 'bg-blue-50 text-brandBlue'}`}>
                            탭으로 전환
                        </span>
                    </button>

                    <div className="mx-5 h-px bg-gray-50" />

                    {/* 안심 귀가 — 히든 */}
                    <div className="hidden">
                    <div className="mx-5 h-px bg-gray-50" />
                    <button
                        onClick={() => { setIsEditingPhone(true); setTempPhone(emergencyPhone === '010-xxxx-xxxx' ? '' : emergencyPhone); }}
                        className="w-full flex items-center gap-4 px-5 py-4 hover:bg-gray-50 transition-colors active:bg-gray-100"
                    >
                        <div className="w-10 h-10 rounded-2xl bg-pink-50 flex items-center justify-center shrink-0">
                            <Shield size={18} className="text-brandPink" />
                        </div>
                        <div className="flex-1 text-left min-w-0">
                            <p className="font-bold text-gray-800 text-sm">안심 귀가</p>
                            <p className="text-xs text-gray-400 truncate mt-0.5">
                                {emergencyPhone === '010-xxxx-xxxx' ? '비상 연락처를 등록해주세요' : emergencyPhone}
                            </p>
                        </div>
                        <ChevronRight size={16} className="text-gray-300 shrink-0" />
                    </button>
                    </div>
                    <div className="pb-2" />
                </div>

                {/* 알림 설정 */}
                <div className="bg-white rounded-3xl overflow-hidden border border-gray-100 shadow-sm">
                    <div className="px-5 pt-4 pb-2">
                        <p className="text-[11px] font-black text-gray-400 uppercase tracking-wide">알림 설정</p>
                    </div>
                    <div
                        onClick={toggleNotifications}
                        className="flex items-center gap-4 px-5 py-4 cursor-pointer hover:bg-gray-50 transition-colors active:bg-gray-100"
                    >
                        <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 transition-colors ${notificationsEnabled ? 'bg-brandYellow/15' : 'bg-gray-100'}`}>
                            {notificationsEnabled
                                ? <BellRing size={18} className="text-brandYellow" />
                                : <Bell size={18} className="text-gray-400" />}
                        </div>
                        <div className="flex-1">
                            <p className="font-bold text-gray-800 text-sm">막차 알림</p>
                            <p className="text-xs text-gray-400 mt-0.5">
                                {notificationsEnabled ? '알림이 켜져 있어요' : '알림이 꺼져 있어요'}
                            </p>
                        </div>
                        <div className={`w-12 h-6 rounded-full p-1 transition-all flex items-center shrink-0 ${notificationsEnabled ? 'bg-brandYellow justify-end' : 'bg-gray-200 justify-start'}`}>
                            <div className="w-4 h-4 bg-white rounded-full shadow-sm" />
                        </div>
                    </div>
                    <div className="pb-2" />
                </div>

                {/* 앱 정보 */}
                <div className="bg-white rounded-3xl overflow-hidden border border-gray-100 shadow-sm">
                    <div className="px-5 pt-4 pb-2">
                        <p className="text-[11px] font-black text-gray-400 uppercase tracking-wide">앱 정보</p>
                    </div>
                    {/* 공지사항 — 히든 */}
                    <div className="hidden">
                    <button onClick={() => setShowMyPageNotices(true)} className="w-full flex items-center gap-4 px-5 py-4 hover:bg-gray-50 transition-colors active:bg-gray-100">
                        <div className="w-10 h-10 rounded-2xl bg-gray-50 flex items-center justify-center shrink-0">
                            <FileText size={18} className="text-gray-400" />
                        </div>
                        <div className="flex-1 text-left">
                            <p className="font-bold text-gray-800 text-sm">공지사항</p>
                        </div>
                        <ChevronRight size={16} className="text-gray-300 shrink-0" />
                    </button>
                    <div className="mx-5 h-px bg-gray-50" />
                    </div>
                    <button onClick={() => setShowCustomerService(true)} className="w-full flex items-center gap-4 px-5 py-4 hover:bg-gray-50 transition-colors active:bg-gray-100">
                        <div className="w-10 h-10 rounded-2xl bg-gray-50 flex items-center justify-center shrink-0">
                            <Phone size={18} className="text-gray-400" />
                        </div>
                        <div className="flex-1 text-left">
                            <p className="font-bold text-gray-800 text-sm">고객센터</p>
                        </div>
                        <ChevronRight size={16} className="text-gray-300 shrink-0" />
                    </button>
                    <div className="mx-5 h-px bg-gray-50" />
                    <button onClick={() => openLegalPage('/privacy')} className="w-full flex items-center gap-4 px-5 py-4 hover:bg-gray-50 transition-colors active:bg-gray-100">
                        <div className="w-10 h-10 rounded-2xl bg-gray-50 flex items-center justify-center shrink-0">
                            <FileText size={18} className="text-gray-400" />
                        </div>
                        <div className="flex-1 text-left">
                            <p className="font-bold text-gray-800 text-sm">개인정보처리방침</p>
                        </div>
                        <ChevronRight size={16} className="text-gray-300 shrink-0" />
                    </button>
                    <div className="mx-5 h-px bg-gray-50" />
                    <button onClick={() => openLegalPage('/terms')} className="w-full flex items-center gap-4 px-5 py-4 hover:bg-gray-50 transition-colors active:bg-gray-100">
                        <div className="w-10 h-10 rounded-2xl bg-gray-50 flex items-center justify-center shrink-0">
                            <FileText size={18} className="text-gray-400" />
                        </div>
                        <div className="flex-1 text-left">
                            <p className="font-bold text-gray-800 text-sm">이용약관</p>
                        </div>
                        <ChevronRight size={16} className="text-gray-300 shrink-0" />
                    </button>
                    <div className="pb-2" />
                </div>

                {/* 로그인 상태에 따라 로그아웃/로그인 버튼 전환 — loginProvider는 실제 소셜 로그인 성공 시에만 채워짐 */}
                {loginProvider ? (
                    <button
                        onClick={async () => {
                            await signOutSupabase();
                            setIsLoggedIn(false);
                            setLoginProvider('');
                            setFavorites([]);
                            setMonthlySavings(0);
                            setTotalSavings(0);
                            setNickname('프로 막차러');
                            setProfileImage('');
                            // 로그아웃 후 새 익명 세션으로 재개 — 다음 로그인 전까지 임시로 즐겨찾기 등 이용 가능
                            ensureAnonymousSession().catch(() => {});
                            // 내 정보는 AppState가 아니라 activeTab으로 제어되는 탭이라 이걸로 이동해야 함
                            setActiveTab('SEARCH');
                        }}
                        className="w-full py-3.5 rounded-2xl bg-gray-100 text-gray-500 font-black text-sm hover:bg-gray-200 transition-colors active:scale-[0.98]"
                    >
                        로그아웃 ({loginProvider})
                    </button>
                ) : (
                    <button
                        onClick={() => setShowLoginOverlay(true)}
                        className="w-full py-3.5 rounded-2xl bg-brandBlue text-white font-black text-sm hover:brightness-110 transition-colors active:scale-[0.98]"
                    >
                        로그인
                    </button>
                )}

                {/* 회원탈퇴 */}
                <button
                    onClick={() => setShowDeleteAccountConfirm(true)}
                    className="w-full py-2 text-gray-300 font-bold text-xs hover:text-gray-400 transition-colors"
                >
                    회원탈퇴
                </button>

                {/* 버전 */}
                <div className="text-center py-4">
                    <p className="text-xs text-gray-400 font-bold">찐막차 v2.1.0</p>
                    <p className="text-[10px] text-gray-300 mt-0.5">Designed for Safe & Fun Nightlife 🌙</p>
                </div>
            </div>
        </div>

        {/* 공지사항 상세 페이지 */}
        {showMyPageNotices && (
            <div
                className="absolute inset-0 z-[60] bg-gray-50 flex flex-col animate-in slide-in-from-right-full duration-300"
                style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
            >
                <header className="px-5 py-4 bg-white sticky top-0 z-20 shadow-sm flex items-center gap-2">
                    <button onClick={() => { setShowMyPageNotices(false); setSelectedNotice(null); }} className="p-2 -ml-2 text-gray-500 hover:bg-gray-100 rounded-full transition-colors">
                        <ChevronLeft size={24} />
                    </button>
                    <h2 className="text-xl font-black text-gray-800">공지사항</h2>
                </header>
                {selectedNotice ? (
                    <div className="flex-1 overflow-y-auto p-6">
                        <button onClick={() => setSelectedNotice(null)} className="flex items-center gap-1 text-gray-400 text-sm font-bold mb-5 hover:text-gray-600">
                            <ChevronLeft size={16} /> 목록으로
                        </button>
                        <div className="mb-4">
                            <div className="flex items-center gap-2 mb-3">
                                <span className="bg-brandPink/10 text-brandPink text-xs font-bold px-2 py-1 rounded-md">공지</span>
                                <span className="text-sm text-gray-400 font-medium">{selectedNotice.date}</span>
                            </div>
                            <h1 className="text-2xl font-black text-gray-800 leading-tight">{selectedNotice.title}</h1>
                        </div>
                        <div className="w-full h-px bg-gray-100 mb-6" />
                        <p className="text-gray-600 text-sm leading-relaxed whitespace-pre-wrap">{selectedNotice.content}</p>
                    </div>
                ) : (
                    <div className="flex-1 overflow-y-auto p-4 space-y-3">
                        {historyData.filter(item => item.type === 'alert').map((item, index) => (
                            <div
                                key={index}
                                onClick={() => setSelectedNotice(item)}
                                className="bg-white rounded-2xl px-5 py-4 border border-gray-100 shadow-sm cursor-pointer hover:bg-gray-50 active:scale-[0.98] transition-all flex items-start gap-4"
                            >
                                <div className="w-10 h-10 rounded-2xl bg-brandPink/10 flex items-center justify-center shrink-0">
                                    <Bell size={18} className="text-brandPink" />
                                </div>
                                <div className="flex-1 min-w-0">
                                    <p className="font-black text-gray-800 text-sm leading-snug">{item.title}</p>
                                    <p className="text-xs text-gray-400 mt-0.5">{item.desc}</p>
                                    <p className="text-[11px] text-gray-300 mt-1 font-medium">{item.date}</p>
                                </div>
                                <ChevronRight size={16} className="text-gray-300 shrink-0 mt-1" />
                            </div>
                        ))}
                    </div>
                )}
            </div>
        )}

        {/* 고객센터 상세 페이지 */}
        {showCustomerService && (
            <div
                className="absolute inset-0 z-[60] bg-gray-50 flex flex-col animate-in slide-in-from-right-full duration-300"
                style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
            >
                <header className="px-5 py-4 bg-white sticky top-0 z-20 shadow-sm flex items-center gap-2">
                    <button onClick={() => setShowCustomerService(false)} className="p-2 -ml-2 text-gray-500 hover:bg-gray-100 rounded-full transition-colors">
                        <ChevronLeft size={24} />
                    </button>
                    <h2 className="text-xl font-black text-gray-800">고객센터</h2>
                </header>
                <div className="flex-1 overflow-y-auto p-5 space-y-4">
                    <div className="bg-white rounded-3xl border border-gray-100 shadow-sm overflow-hidden">
                        <div className="px-5 pt-5 pb-3">
                            <p className="text-[11px] font-black text-gray-400 uppercase tracking-wide mb-4">문의 연락처</p>
                            <a href="http://pf.kakao.com/_EiWxnX" target="_blank" rel="noopener noreferrer" className="flex items-center gap-4 py-3 hover:bg-gray-50 rounded-2xl px-1 transition-colors active:scale-[0.98]">
                                <div className="w-10 h-10 rounded-2xl bg-[#FEE500] flex items-center justify-center shrink-0 text-base">
                                    💬
                                </div>
                                <div className="flex-1">
                                    <p className="text-[11px] text-gray-400 font-bold">카카오톡 채널</p>
                                    <p className="text-sm font-black text-gray-800">찐막차 채널 문의하기</p>
                                </div>
                                <ChevronRight size={16} className="text-gray-300 shrink-0" />
                            </a>
                            <div className="mx-1 h-px bg-gray-50 my-1" />
                            <a href="mailto:ksw@onion.co.kr" className="flex items-center gap-4 py-3 hover:bg-gray-50 rounded-2xl px-1 transition-colors active:scale-[0.98]">
                                <div className="w-10 h-10 rounded-2xl bg-blue-50 flex items-center justify-center shrink-0">
                                    <Mail size={18} className="text-brandBlue" />
                                </div>
                                <div className="flex-1">
                                    <p className="text-[11px] text-gray-400 font-bold">이메일</p>
                                    <p className="text-sm font-black text-gray-800">ksw@onion.co.kr</p>
                                </div>
                                <ChevronRight size={16} className="text-gray-300 shrink-0" />
                            </a>
                            <div className="mx-1 h-px bg-gray-50 my-1" />
                            <a href="tel:032-324-9817" className="flex items-center gap-4 py-3 hover:bg-gray-50 rounded-2xl px-1 transition-colors active:scale-[0.98]">
                                <div className="w-10 h-10 rounded-2xl bg-green-50 flex items-center justify-center shrink-0">
                                    <Phone size={18} className="text-green-500" />
                                </div>
                                <div className="flex-1">
                                    <p className="text-[11px] text-gray-400 font-bold">전화</p>
                                    <p className="text-sm font-black text-gray-800">032-324-9817</p>
                                </div>
                                <ChevronRight size={16} className="text-gray-300 shrink-0" />
                            </a>
                        </div>
                        <div className="px-5 pb-5">
                            <div className="bg-blue-50 rounded-2xl px-4 py-3 mt-2">
                                <p className="text-xs text-brandBlue font-bold">운영 시간</p>
                                <p className="text-xs text-blue-600 font-medium mt-0.5">평일 09:00 ~ 18:00 (주말·공휴일 휴무)</p>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        )}

        {/* 닉네임 편집 모달 */}
        {isEditingProfile && (
            <div className="absolute inset-0 z-[60] bg-black/60 flex items-end backdrop-blur-sm">
                <div className="bg-white w-full rounded-t-[2rem] p-6 shadow-2xl">
                    <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-5" />
                    <p className="text-lg font-black text-gray-800 mb-5">프로필 편집</p>

                    {/* 프로필 사진 */}
                    <div className="flex flex-col items-center mb-6">
                        <div className="relative">
                            <div className="w-20 h-20 rounded-full bg-gray-100 border-2 border-gray-200 flex items-center justify-center overflow-hidden">
                                {tempProfileImage
                                    ? <img src={tempProfileImage} className="w-full h-full object-cover" alt="미리보기" />
                                    : profileImage
                                        ? <img src={profileImage} className="w-full h-full object-cover" alt="프로필" />
                                        : <User size={36} className="text-gray-400" />}
                            </div>
                            <label className="absolute bottom-0 right-0 w-7 h-7 bg-brandBlue rounded-full flex items-center justify-center cursor-pointer shadow-md hover:bg-blue-600 transition-colors">
                                <Camera size={14} className="text-white" />
                                <input
                                    type="file"
                                    accept="image/*"
                                    className="hidden"
                                    onChange={(e) => {
                                        const file = e.target.files?.[0];
                                        if (!file) return;
                                        const reader = new FileReader();
                                        reader.onload = (ev) => setTempProfileImage(ev.target?.result as string);
                                        reader.readAsDataURL(file);
                                    }}
                                />
                            </label>
                        </div>
                        <p className="text-xs text-gray-400 mt-2 font-medium">사진을 눌러 변경하세요</p>
                    </div>

                    {/* 닉네임 */}
                    <p className="text-xs font-black text-gray-400 mb-2 uppercase tracking-wide">닉네임</p>
                    <input
                        type="text"
                        value={tempNickname}
                        onChange={(e) => setTempNickname(e.target.value)}
                        placeholder="새 닉네임 (최대 10자)"
                        className="w-full bg-gray-50 border-2 border-transparent focus:border-brandBlue rounded-2xl px-5 py-4 mb-5 focus:outline-none font-bold text-gray-800"
                        maxLength={10}
                    />
                    <div className="flex gap-3">
                        <button onClick={() => setIsEditingProfile(false)} className="flex-1 py-4 text-gray-500 bg-gray-100 rounded-2xl font-bold">취소</button>
                        <button onClick={saveNickname} className="flex-1 py-4 text-white bg-brandBlue rounded-2xl font-black shadow-md shadow-blue-200">저장</button>
                    </div>
                </div>
            </div>
        )}

        {/* 즐겨찾기 관리 바텀시트 */}
        {showFavoritesSheet && (
            <div className="absolute inset-0 z-[60] bg-black/60 flex items-end backdrop-blur-sm">
                <div className="bg-white w-full rounded-t-[2rem] p-6 shadow-2xl max-h-[85vh] overflow-y-auto">
                    <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-5" />

                    {!favoriteForm ? (
                        <>
                            <div className="flex items-center justify-between mb-1">
                                <p className="text-lg font-black text-gray-800">즐겨찾기 관리</p>
                                <button onClick={() => setShowFavoritesSheet(false)} className="p-1 hover:bg-gray-100 rounded-full">
                                    <X size={20} />
                                </button>
                            </div>
                            <p className="text-sm text-gray-400 mb-4">자주 가는 곳을 저장하면 검색 화면에서 한 번에 골라 쓸 수 있어요 ⭐</p>

                            {favoritesLoading ? (
                                <p className="text-center text-sm text-gray-400 py-8">불러오는 중...</p>
                            ) : favorites.length === 0 ? (
                                <p className="text-center text-sm text-gray-400 py-8">아직 등록된 즐겨찾기가 없어요</p>
                            ) : (
                                <div className="space-y-2 mb-4">
                                    {favorites.map(fav => (
                                        <div key={fav.id} className="flex items-center gap-3 bg-gray-50 rounded-2xl px-4 py-3">
                                            <Star size={16} className="text-brandYellow shrink-0" />
                                            <div className="flex-1 min-w-0">
                                                <p className="font-bold text-gray-800 text-sm">{fav.label}</p>
                                                <p className="text-xs text-gray-400 truncate">{fav.address}</p>
                                            </div>
                                            <button onClick={() => openFavoriteForm(fav)} className="p-2 hover:bg-gray-100 rounded-full shrink-0">
                                                <Edit2 size={15} className="text-gray-400" />
                                            </button>
                                            <button onClick={() => removeFavorite(fav.id)} className="p-2 hover:bg-gray-100 rounded-full shrink-0">
                                                <Trash2 size={15} className="text-brandPink" />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}

                            <button
                                onClick={() => openFavoriteForm('new')}
                                className="w-full py-3 rounded-2xl text-sm border-2 border-dashed border-gray-200 text-gray-500 font-bold flex items-center justify-center gap-2 hover:bg-gray-50"
                            >
                                <Plus size={16} />
                                즐겨찾기 추가
                            </button>
                        </>
                    ) : (
                        <>
                            <p className="text-lg font-black text-gray-800 mb-1">
                                {favoriteForm === 'new' ? '즐겨찾기 추가' : '즐겨찾기 수정'}
                            </p>
                            <p className="text-sm text-gray-400 mb-4">이름과 주소를 입력해주세요</p>

                            <div className="flex gap-2 mb-4">
                                {(['HOME', 'WORK', 'CUSTOM'] as FavoriteKind[]).map(kind => (
                                    <button
                                        key={kind}
                                        onClick={() => setFavoriteFormKind(kind)}
                                        className={`flex-1 py-2.5 rounded-xl text-sm font-bold transition-all ${favoriteFormKind === kind ? 'bg-brandBlue text-white' : 'bg-gray-100 text-gray-500'}`}
                                    >
                                        {kind === 'HOME' ? '집' : kind === 'WORK' ? '회사' : '커스텀'}
                                    </button>
                                ))}
                            </div>

                            <input
                                type="text"
                                value={favoriteFormLabel}
                                onChange={(e) => setFavoriteFormLabel(e.target.value)}
                                placeholder="예: 집, 회사, 헬스장"
                                className="w-full bg-gray-50 border-2 border-transparent focus:border-brandBlue rounded-2xl px-5 py-4 mb-3 focus:outline-none font-bold"
                            />

                            <div className="relative mb-4">
                                <input
                                    type="text"
                                    value={favoriteFormAddress}
                                    onChange={(e) => setFavoriteFormAddress(e.target.value)}
                                    placeholder="예: 서울 강남구 강남대로 123"
                                    className="w-full bg-gray-50 border-2 border-transparent focus:border-brandBlue rounded-2xl px-5 py-4 pr-[7.5rem] focus:outline-none font-bold"
                                />
                                <button
                                    onClick={() => setPostcodeTarget('favorite')}
                                    className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-1.5 bg-brandBlue text-white text-xs font-black px-3 py-2 rounded-xl shadow-sm active:scale-95 transition-transform"
                                >
                                    <Search size={13} />
                                    주소 검색
                                </button>
                            </div>

                            <div className="flex gap-3">
                                <button onClick={() => setFavoriteForm(null)} className="flex-1 py-4 text-gray-500 bg-gray-100 rounded-2xl font-bold">취소</button>
                                <button onClick={saveFavoriteForm} className="flex-1 py-4 text-white bg-brandBlue rounded-2xl font-black shadow-md shadow-blue-200">저장</button>
                            </div>
                        </>
                    )}
                </div>
            </div>
        )}

        {/* 이용 히스토리 바텀시트 */}
        {showHistorySheet && (
            <div className="absolute inset-0 z-[60] bg-black/60 flex items-end backdrop-blur-sm">
                <div className="bg-white w-full rounded-t-[2rem] p-6 shadow-2xl max-h-[85vh] overflow-y-auto">
                    <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-5" />

                    <div className="flex items-center justify-between mb-1">
                        <p className="text-lg font-black text-gray-800">이용 히스토리</p>
                        <button onClick={() => setShowHistorySheet(false)} className="p-1 hover:bg-gray-100 rounded-full">
                            <X size={20} />
                        </button>
                    </div>
                    <p className="text-sm text-gray-400 mb-4">최근에 절약한 여정들을 확인해보세요 🎉</p>

                    {historyLoading && historyItems.length === 0 ? (
                        <p className="text-center text-sm text-gray-400 py-8">불러오는 중...</p>
                    ) : historyItems.length === 0 ? (
                        <p className="text-center text-sm text-gray-400 py-8">아직 이용 기록이 없어요 — 경로 검색 후 '이 경로로 귀가하기'를 눌러보세요!</p>
                    ) : (
                        <div className="space-y-2 mb-2">
                            {historyItems.map(item => {
                                const d = new Date(item.createdAt);
                                const dateLabel = d.toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' });
                                const timeLabel = d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
                                return (
                                    <div key={item.id} className="flex items-center gap-3 bg-gray-50 rounded-2xl px-4 py-3">
                                        <div className="text-center shrink-0 w-12">
                                            <p className="text-[11px] font-bold text-gray-400">{dateLabel}</p>
                                            <p className="text-[10px] text-gray-300">{timeLabel}</p>
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <p className="font-bold text-gray-800 text-sm truncate">{item.startLoc} → {item.endLoc}</p>
                                        </div>
                                        <span className="text-xs font-black text-brandMint shrink-0">+{item.savedAmount.toLocaleString()}원</span>
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    {historyHasMore && (
                        <button
                            onClick={() => loadHistory(false)}
                            disabled={historyLoading}
                            className="w-full py-3 rounded-2xl text-sm border-2 border-dashed border-gray-200 text-gray-500 font-bold hover:bg-gray-50 disabled:opacity-50"
                        >
                            {historyLoading ? '불러오는 중...' : '더 보기'}
                        </button>
                    )}
                </div>
            </div>
        )}

        {/* 비상 연락처 편집 모달 */}
        {isEditingPhone && (
            <div className="absolute inset-0 z-[60] bg-black/60 flex items-end backdrop-blur-sm">
                <div className="bg-white w-full rounded-t-[2rem] p-6 shadow-2xl">
                    <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-5" />
                    <p className="text-lg font-black text-gray-800 mb-1">안심 귀가 연락처</p>
                    <p className="text-sm text-gray-400 mb-4">귀가 완료 시 보호자에게 알림을 보낼 수 있어요 🛡️</p>
                    <input
                        type="tel"
                        value={tempPhone}
                        onChange={(e) => setTempPhone(e.target.value)}
                        placeholder="010-0000-0000"
                        className="w-full bg-gray-50 border-2 border-transparent focus:border-brandPink rounded-2xl px-5 py-4 mb-4 focus:outline-none font-bold"
                        autoFocus
                    />
                    <div className="flex gap-3">
                        <button onClick={() => setIsEditingPhone(false)} className="flex-1 py-4 text-gray-500 bg-gray-100 rounded-2xl font-bold">취소</button>
                        <button onClick={saveEmergencyPhone} className="flex-1 py-4 text-white bg-brandPink rounded-2xl font-black shadow-md shadow-red-200">저장</button>
                    </div>
                </div>
            </div>
        )}

        {/* 주소 검색 팝업 (MY_PAGE) */}
        {postcodeTarget === 'favorite' && (
            <div className="absolute inset-0 z-[70] bg-black/60 flex items-center justify-center p-4 backdrop-blur-md">
                <div className="bg-white w-full max-w-md rounded-2xl overflow-hidden shadow-2xl relative">
                    <div className="flex justify-between items-center p-4 border-b">
                        <h3 className="font-bold text-lg">주소 검색</h3>
                        <button onClick={() => setPostcodeTarget(null)} className="p-1 hover:bg-gray-100 rounded-full">
                            <X size={20} />
                        </button>
                    </div>
                    <div className="h-[400px] overflow-y-auto">
                        <DaumPostcode
                            onComplete={(data) => {
                                setFavoriteFormAddress(data.address);
                                setPostcodeTarget(null);
                            }}
                            autoClose={false}
                        />
                    </div>
                </div>
            </div>
        )}

        {/* 회원탈퇴 확인 */}
        {showDeleteAccountConfirm && (
            <div className="absolute inset-0 z-[70] bg-black/60 flex items-end backdrop-blur-sm">
                <div className="bg-white w-full rounded-t-[2rem] p-6 shadow-2xl">
                    <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-5" />
                    <p className="text-lg font-black text-gray-800 mb-1">정말 탈퇴하시겠어요?</p>
                    <p className="text-sm text-gray-400 mb-6">계정과 즐겨찾기·절약 기록 등 저장된 정보가 모두 삭제되고<br/>복구할 수 없어요.</p>
                    <div className="flex gap-3">
                        <button onClick={() => setShowDeleteAccountConfirm(false)} className="flex-1 py-4 text-gray-500 bg-gray-100 rounded-2xl font-bold">취소</button>
                        <button onClick={handleDeleteAccount} className="flex-1 py-4 text-white bg-brandPink rounded-2xl font-black shadow-md shadow-red-200">탈퇴하기</button>
                    </div>
                </div>
            </div>
        )}
    </div>
    );
  };

  const renderLogin = () => (
    <div className="flex flex-col h-full px-6 pt-10 pb-8 bg-gradient-to-b from-blue-50 to-white overflow-y-auto">

      {/* 로고 영역 — 메인 화면과 동일한 구조 */}
      <div className="flex-1 flex flex-col items-center justify-center">
        <div className="text-center mb-10">
          <div className="flex justify-center mb-6">
            <div className="relative w-28 h-28 animate-float">
              <div className="absolute inset-0 bg-brandBlue/30 rounded-full blur-2xl" />
              <img src="/icons/icon-512.png" alt="찐막차" className="relative w-full h-full drop-shadow-2xl" />
              <div className="absolute top-0 right-0 bg-brandPink text-white text-[10px] font-bold px-2.5 py-1 rounded-full shadow-lg transform rotate-12">
                막차 구조대
              </div>
            </div>
          </div>
          <h1 className="text-5xl font-black tracking-tight text-gray-800 drop-shadow-sm">
            찐<span className="text-brandBlue">막차</span>
          </h1>
          <p className="text-gray-500 font-medium mt-3 bg-white px-5 py-2 rounded-full inline-block shadow-sm border border-gray-100">
            택시비 아껴서 <span className="text-brandPink font-bold">3차</span> 가자! 🍻
          </p>
        </div>

        {/* 로그인 카드 — 메인 화면 입력 카드와 동일한 스타일 */}
        <div className="w-full bg-white p-7 rounded-[2rem] border border-gray-100 shadow-xl space-y-3">
          <p className="text-center text-sm font-black text-gray-400 mb-4 uppercase tracking-widest">간편 로그인 / 회원가입</p>

          {/* 카카오 */}
          <button
            onClick={() => handleSocialLogin('kakao')}
            className="w-full flex items-center gap-3 bg-[#FEE500] rounded-2xl px-5 py-4 font-black text-gray-900 active:scale-[0.98] transition-all shadow-md shadow-yellow-100 hover:brightness-95"
          >
            <div className="w-8 h-8 flex items-center justify-center shrink-0">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
                <path fill="#000000" d="M12 3C6.477 3 2 6.463 2 10.735c0 2.755 1.865 5.176 4.671 6.548-.206.767-1.323 4.94-1.365 5.264 0 0-.027.23.121.318a.437.437 0 0 0 .34.02c.446-.063 5.166-3.379 5.984-3.958.732.107 1.487.163 2.249.163 5.523 0 10-3.463 10-7.735C24 6.463 19.523 3 12 3"/>
              </svg>
            </div>
            <span className="flex-1 text-center text-[15px]">카카오로 시작하기</span>
          </button>

          {/* 네이버 — Supabase 커스텀 프로바이더 구조적 한계로 로그인 완료 불가, 서버 구현 전까지 숨김 */}
          {/* <button
            onClick={() => handleSocialLogin('naver')}
            className="w-full flex items-center gap-3 bg-[#03C75A] rounded-2xl px-5 py-4 font-black text-white active:scale-[0.98] transition-all shadow-md shadow-green-100 hover:brightness-95"
          >
            <div className="w-8 h-8 rounded-xl bg-white/20 flex items-center justify-center shrink-0 text-sm font-black">N</div>
            <span className="flex-1 text-center text-[15px]">네이버로 시작하기</span>
          </button> */}

          {/* 구글 */}
          <button
            onClick={() => handleSocialLogin('google')}
            className="w-full flex items-center gap-3 bg-white border-2 border-gray-100 rounded-2xl px-5 py-4 font-black text-gray-700 active:scale-[0.98] transition-all shadow-md hover:bg-gray-50"
          >
            <div className="w-8 h-8 rounded-xl bg-gray-50 flex items-center justify-center shrink-0">
              <svg width="17" height="17" viewBox="0 0 48 48">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
                <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.18 1.48-4.97 2.31-8.16 2.31-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
              </svg>
            </div>
            <span className="flex-1 text-center text-[15px]">구글로 시작하기</span>
          </button>

          {/* 애플 */}
          <button
            onClick={() => handleSocialLogin('apple')}
            className="w-full flex items-center gap-3 bg-black rounded-2xl px-5 py-4 font-black text-white active:scale-[0.98] transition-all shadow-md hover:brightness-110"
          >
            <div className="w-8 h-8 flex items-center justify-center shrink-0">
              <svg width="17" height="20" viewBox="0 0 384 512">
                <path fill="#FFFFFF" d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z"/>
              </svg>
            </div>
            <span className="flex-1 text-center text-[15px]">Apple로 시작하기</span>
          </button>
        </div>
      </div>

      <p className="text-center text-[11px] text-gray-300 font-medium mt-6 leading-relaxed">
        가입 시{' '}
        <a href="/terms" target="_blank" rel="noopener noreferrer" onClick={(e) => { e.preventDefault(); openLegalPage('/terms'); }} className="underline">이용약관</a>
        {' '}및{' '}
        <a href="/privacy" target="_blank" rel="noopener noreferrer" onClick={(e) => { e.preventDefault(); openLegalPage('/privacy'); }} className="underline">개인정보처리방침</a>
        에 동의하게 됩니다.
      </p>
    </div>
  );

  const renderLoading = () => (
      <div className="flex flex-col h-full items-center justify-center p-6 space-y-8 text-center bg-blue-50">
          <div className="relative">
              <div className="w-24 h-24 border-8 border-white border-t-brandBlue rounded-full animate-spin shadow-lg"></div>
              <div className="absolute inset-0 flex items-center justify-center text-3xl animate-bounce">🤔</div>
          </div>
          <div>
              <h2 className="text-3xl font-black text-gray-800 mb-3">최적의 경로 계산 중!</h2>
              <p className="text-gray-500 text-lg">막차 시간표 확인하고<br/>택시비 계산하는 중이에요...</p>
          </div>
      </div>
  );

  const renderResults = () => (
    <div className="flex flex-col h-full bg-gray-50">
        {/* Header: 출발지 → 도착지 + 필터 버튼 */}
        <header className="px-4 py-3 flex items-center gap-2 bg-white/90 backdrop-blur-md sticky top-0 z-20 shadow-sm">
            <button onClick={handleBack} className="p-2 -ml-1 text-gray-400 hover:text-gray-800 rounded-full hover:bg-gray-100 transition-colors shrink-0">
                <ChevronLeft className="w-6 h-6" />
            </button>
            <div className="flex-1 min-w-0">
                <p className="text-[10px] text-gray-400 font-bold uppercase tracking-wide flex items-center gap-1 flex-wrap">
                    <span className="bg-orange-100 text-orange-500 px-1.5 py-0.5 rounded-full text-[9px] font-black">🚕 하이브리드 추천 중</span>
                    {filterDepartureTime && (
                        <span className="bg-blue-100 text-blue-600 px-1.5 py-0.5 rounded-full text-[9px] font-black">🕐 {filterDepartureTime} 기준</span>
                    )}
                </p>
                <h2 className="text-sm font-black text-gray-800 truncate flex items-center gap-1">
                    <span className="truncate max-w-[100px]">{startLoc}</span>
                    <ArrowRight size={11} className="shrink-0 text-gray-400" />
                    <span className="truncate max-w-[100px]">{endLoc}</span>
                </h2>
            </div>
            <button
                onClick={() => setFilterOpen((v: boolean) => !v)}
                className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-black transition-colors ${filterOpen || filterMaxTaxi < 99999 || filterMaxWalk < 99 || filterMaxTransfer < 9 || filterDepartureTime || filterExcludeTaxi ? 'bg-brandBlue text-white' : 'bg-gray-100 text-gray-600'}`}
            >
                <Settings size={13} />
                필터{(filterMaxTaxi < 99999 || filterMaxWalk < 99 || filterMaxTransfer < 9 || filterDepartureTime || filterExcludeTaxi) ? ' ●' : ''}
            </button>
        </header>

        {/* 필터 패널 */}
        {filterOpen && (
            <div className="bg-white border-b border-gray-100 px-4 pt-4 pb-3 space-y-3 shadow-sm">
                {/* 출발 시간 */}
                <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-gray-600">출발 시간</span>
                    <div className="flex items-center gap-2">
                        <input
                            type="time"
                            value={pendingFilters.departureTime}
                            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                                setPendingFilters({ ...pendingFilters, departureTime: e.target.value })}
                            className="text-xs font-bold text-gray-800 border border-gray-200 rounded-lg px-2 py-1 focus:outline-none focus:border-brandBlue"
                        />
                        {pendingFilters.departureTime && (
                            <button onClick={() => setPendingFilters({ ...pendingFilters, departureTime: '' })} className="text-gray-400 hover:text-gray-600">
                                <X size={14} />
                            </button>
                        )}
                    </div>
                </div>
                {/* 최대 택시비 */}
                <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-gray-600">최대 택시비</span>
                    <button
                        onClick={() => { setFilterPickerTemp(pendingFilters.maxTaxi); setFilterModalType('taxi'); }}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 rounded-full text-xs font-black text-gray-700 hover:bg-gray-200 transition-colors"
                    >
                        {pendingFilters.maxTaxi >= 99999 ? '제한없음' : `${pendingFilters.maxTaxi.toLocaleString()}원 이하`}
                        <ChevronRight size={12} className="text-gray-400" />
                    </button>
                </div>
                {/* 최대 도보 시간 */}
                <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-gray-600">최대 도보</span>
                    <button
                        onClick={() => { setFilterPickerTemp(pendingFilters.maxWalk); setFilterModalType('walk'); }}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 rounded-full text-xs font-black text-gray-700 hover:bg-gray-200 transition-colors"
                    >
                        {pendingFilters.maxWalk >= 99 ? '제한없음' : `${pendingFilters.maxWalk}분 이하`}
                        <ChevronRight size={12} className="text-gray-400" />
                    </button>
                </div>
                {/* 최대 환승 횟수 */}
                <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-gray-600">최대 환승</span>
                    <div className="flex gap-1.5">
                        {[9, 0, 1, 2, 3].map(v => (
                            <button key={v}
                                onClick={() => setPendingFilters({ ...pendingFilters, maxTransfer: v })}
                                className={`text-[11px] font-black px-2.5 py-1 rounded-full transition-colors ${pendingFilters.maxTransfer === v ? 'bg-brandBlue text-white' : 'bg-gray-100 text-gray-600'}`}>
                                {v === 9 ? '전체' : v === 0 ? '직통' : `${v}회`}
                            </button>
                        ))}
                    </div>
                </div>
                {/* 택시 제외 */}
                <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-gray-600">택시 제외</span>
                    <button
                        onClick={() => setPendingFilters({ ...pendingFilters, excludeTaxi: !pendingFilters.excludeTaxi })}
                        className={`relative w-11 h-6 rounded-full transition-colors ${pendingFilters.excludeTaxi ? 'bg-brandBlue' : 'bg-gray-200'}`}
                    >
                        <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${pendingFilters.excludeTaxi ? 'translate-x-5' : 'translate-x-0'}`} />
                    </button>
                </div>
                {/* 초기화 / 적용 버튼 */}
                <div className="flex gap-2 pt-1">
                    <button
                        onClick={() => setPendingFilters({ departureTime: '', maxTaxi: 99999, maxWalk: 99, maxTransfer: 9, excludeTaxi: false })}
                        className="flex-1 py-2.5 rounded-2xl bg-gray-100 text-gray-500 font-black text-sm"
                    >초기화</button>
                    <button
                        onClick={handleApplyFilters}
                        disabled={isRefetchingRoutes}
                        className="flex-2 px-6 py-2.5 rounded-2xl bg-brandBlue text-white font-black text-sm shadow-md shadow-blue-200 flex items-center justify-center gap-2 disabled:opacity-60"
                    >
                        {isRefetchingRoutes
                            ? <><div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />경로 탐색 중</>
                            : '적용'}
                    </button>
                </div>
            </div>
        )}

        {/* 재조회 오류 배너 */}
        {error && appState === AppState.RESULTS && (
            <div className="mx-4 mt-3 bg-red-50 border border-red-100 rounded-2xl px-4 py-3 flex items-start gap-2">
                <span className="text-red-400 shrink-0 mt-0.5">⚠️</span>
                <div className="flex-1 min-w-0">
                    <p className="text-red-600 text-xs font-black">{error}</p>
                </div>
                <button onClick={() => setError('')} className="text-red-300 hover:text-red-400 shrink-0">
                    <X size={14} />
                </button>
            </div>
        )}

        <div
            ref={resultsScrollRef}
            className="flex-1 overflow-y-auto pt-0 pb-4 px-4 space-y-4"
            onTouchStart={(e) => {
                if ((resultsScrollRef.current?.scrollTop ?? 1) === 0) {
                    pullStartYRef.current = e.touches[0].clientY;
                } else {
                    pullStartYRef.current = 0;
                }
            }}
            onTouchMove={(e) => {
                if (pullStartYRef.current === 0) return;
                const delta = e.touches[0].clientY - pullStartYRef.current;
                if (delta > 0 && (resultsScrollRef.current?.scrollTop ?? 0) === 0) {
                    setPullDeltaY(Math.min(delta * 0.5, 70));
                } else {
                    pullStartYRef.current = 0;
                    setPullDeltaY(0);
                }
            }}
            onTouchEnd={() => {
                if (pullDeltaY > 50 && !isPullRefreshing) {
                    handlePullRefresh();
                }
                pullStartYRef.current = 0;
                setPullDeltaY(0);
            }}
        >
            {/* Pull-to-refresh 인디케이터 */}
            <div
                className="flex justify-center items-center overflow-hidden transition-all duration-300"
                style={{ height: isPullRefreshing ? 48 : pullDeltaY > 10 ? pullDeltaY : 0 }}
            >
                <div
                    className={`w-8 h-8 border-[3px] border-brandBlue/20 border-t-brandBlue rounded-full ${isPullRefreshing ? 'animate-spin' : ''}`}
                    style={{ transform: isPullRefreshing ? undefined : `rotate(${pullDeltaY * 4}deg)` }}
                />
            </div>

            {/* 카카오 채널 알림 배너 — 앱 출시 후에도 유효한 문구라 웹/앱 둘 다 노출 */}
            <a
                href="http://pf.kakao.com/_EiWxnX"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2.5 bg-[#FEE500] rounded-2xl px-4 py-1.5 active:scale-[0.98] transition-transform no-underline"
            >
                <span className="text-base shrink-0">💬</span>
                <p className="flex-1 font-black text-[#3C1E1E] text-sm">채널 추가하고 소식 받기 🔔</p>
                <ChevronRight size={15} className="text-[#3C1E1E]/40 shrink-0" />
            </a>

            {/* 오늘의 찐막차 배너 — 히든 처리 */}
            <div className="hidden">
            <div
                onClick={() => ldtResult && setAppState(AppState.LDT_DETAIL)}
                className={`rounded-3xl overflow-hidden shadow-lg relative cursor-pointer active:scale-[0.98] transition-transform ${ldtResult?.routeExistsNow === false ? 'bg-gray-800' : 'bg-gradient-to-br from-[#1a1a2e] via-[#16213e] to-[#0f3460]'}`}
            >
                <div className="absolute inset-0 opacity-20" style={{ background: 'radial-gradient(circle at 80% 20%, #f72585 0%, transparent 60%)' }} />
                <div className="relative p-5">
                    <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] font-black text-white/60 uppercase tracking-widest">오늘의 찐막차</span>
                        {ldtResult && <ChevronRight size={16} className="text-white/40" />}
                    </div>
                    {ldtLoading && !ldtResult ? (
                        <div className="flex items-center gap-3 py-2">
                            <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                            <span className="text-white/60 text-sm font-bold">막차 시각 계산 중...</span>
                        </div>
                    ) : ldtResult?.routeExistsNow === false ? (
                        <div>
                            <p className="text-2xl font-black text-white mb-1">지금은 귀가 경로 없음</p>
                            <p className="text-white/50 text-xs font-bold">택시 이용을 고려해보세요</p>
                        </div>
                    ) : ldtResult ? (
                        <div>
                            <p className="text-5xl font-black text-white tracking-tight mb-1">{ldtResult.latestDepartureTime}</p>
                            <p className="text-white/60 text-xs font-bold mb-1">
                                {ldtResult.reachedSearchLimit
                                    ? '심야버스 운행 중 · 새벽 04시까지 귀가 가능'
                                    : '대중교통+택시로 귀가 가능한 마지막 출발 시각'}
                            </p>
                            <p className="text-white/40 text-xs font-bold">
                                {ldtResult.remainingMinutes > 0
                                    ? `지금부터 ${ldtResult.remainingMinutes >= 60 ? `${Math.floor(ldtResult.remainingMinutes / 60)}시간 ${ldtResult.remainingMinutes % 60}분` : `${ldtResult.remainingMinutes}분`} 남음`
                                    : '막차 시각이 지났어요'}
                            </p>
                            {ldtResult.hybridBonus && ldtResult.hybridBonus > 0 && (
                                <div className="mt-3 bg-white/10 rounded-2xl px-3 py-2 flex items-center gap-2">
                                    <Car size={13} className="text-yellow-300 shrink-0" />
                                    <span className="text-yellow-300 text-xs font-black">
                                        택시 첫 구간 이용 시 +{ldtResult.hybridBonus}분 더 가능
                                    </span>
                                </div>
                            )}
                        </div>
                    ) : (
                        <p className="text-white/40 text-sm font-bold py-2">검색 후 표시됩니다</p>
                    )}
                </div>
            </div>
            </div>{/* 오늘의 찐막차 히든 끝 */}

            {filteredRoutes.length === 0 && routes.length > 0 && (
                <div className="bg-white rounded-2xl p-5 text-center shadow-sm border border-gray-100">
                    <p className="text-gray-500 font-bold text-sm">필터 조건에 맞는 경로가 없어요</p>
                    <button onClick={() => { setFilterMaxTaxi(99999); setFilterMaxWalk(99); setFilterMaxTransfer(9); setFilterExcludeTaxi(false); }} className="mt-2 text-brandBlue text-xs font-black">필터 초기화</button>
                </div>
            )}
            {filteredRoutes.map((route: HybridRoute, index: number) => {
                const firstWalkMinutes = route.segments[0]?.type === 'walk' ? route.segments[0].durationMinutes : 0;
                const firstTransitSeg = route.segments.find(s => s.type !== 'walk');
                const arrDate = (() => {
                    const [dh, dm] = route.departureTime.split(':').map(Number);
                    const d = new Date();
                    d.setHours(dh, dm, 0, 0);
                    if (d.getTime() < Date.now() - 300000) d.setDate(d.getDate() + 1);
                    return new Date(d.getTime() + route.totalDuration * 60000);
                })();
                const arrH = arrDate.getHours();
                const arrM = arrDate.getMinutes();
                const arrStr = `${arrH < 12 ? '오전' : '오후'} ${arrH === 0 ? 12 : arrH > 12 ? arrH - 12 : arrH}:${arrM.toString().padStart(2, '0')}`;
                const durStr = route.totalDuration >= 60
                    ? `${Math.floor(route.totalDuration / 60)}시간 ${route.totalDuration % 60 > 0 ? `${route.totalDuration % 60}분` : ''}`
                    : `${route.totalDuration}분`;

                const accentColors = ['#3B82F6', '#06D6A0', '#8B5CF6'];
                const accent = accentColors[index] || '#3B82F6';

                return (
                    <div
                        key={route.id}
                        onClick={() => handleSelectRoute(route)}
                        className="bg-white rounded-[2rem] overflow-hidden border border-gray-100 cursor-pointer shadow-lg hover:shadow-xl hover:-translate-y-0.5 transition-all relative"
                    >
                        <div className="p-5">
                            {/* 카드 헤더: 배지 + 벨 */}
                            <div className="flex justify-between items-center mb-4">
                                <div className="flex items-center gap-2 flex-wrap">
                                    <span
                                        className="text-white text-[11px] font-black px-3 py-1 rounded-full shadow-sm"
                                        style={{ backgroundColor: accent }}
                                    >
                                        {route.routeLabel ?? `추천 ${index + 1}`}
                                    </span>
                                    {route.timeSavedByTaxi != null && route.timeSavedByTaxi > 0 && (
                                        <span className="text-[11px] font-black px-2.5 py-1 rounded-full bg-orange-100 text-orange-500 border border-orange-200">
                                            🚕 {route.timeSavedByTaxi}분 단축
                                        </span>
                                    )}
                                    <span className="text-xs font-bold text-gray-400">
                                        🚏 {route.transferPoint}
                                    </span>
                                </div>
                                <button
                                    onClick={(e) => handleOpenNotificationModal(e, route.id)}
                                    className="p-2 bg-gray-50 text-gray-400 hover:bg-brandBlue hover:text-white rounded-full transition-colors active:scale-95"
                                >
                                    <BellRing size={18} />
                                </button>
                            </div>

                            {/* 경로 비교 메모 */}
                            {route.comparisonNote && (
                                <p className="text-[11px] font-bold text-gray-400 mb-3 -mt-2">
                                    {route.comparisonNote}
                                </p>
                            )}

                            {/* 시간 + 도착 */}
                            <div className="flex items-end justify-between mb-3">
                                <div>
                                    <p className="text-[10px] text-gray-400 font-bold mb-0.5">총 소요시간</p>
                                    <p className="text-3xl font-black text-gray-900">{durStr}</p>
                                </div>
                                <div className="text-right">
                                    <p className="text-[10px] text-gray-400 font-bold mb-0.5">도착 예정</p>
                                    <p className="text-lg font-black text-gray-700">{arrStr}</p>
                                </div>
                            </div>

                            {/* 비용 */}
                            <div className="flex flex-wrap items-center gap-2 mb-4">
                                <span className="text-base font-black text-gray-800">{route.hybridTotalCost.toLocaleString()}원</span>
                                {route.taxiWalkCost > 0 && (
                                    <span className="bg-orange-50 text-orange-500 text-xs font-black px-2.5 py-1 rounded-full border border-orange-200">
                                        🚕 택시 {route.taxiWalkCost.toLocaleString()}원 포함
                                    </span>
                                )}
                                <span className="bg-brandMint/10 text-brandMint text-xs font-black px-2.5 py-1 rounded-full border border-brandMint/20">
                                    택시 대비 -{route.savedAmount.toLocaleString()}원
                                </span>
                                {route.fullTaxiMinutes != null && (() => {
                                    const diff = route.totalDuration - route.fullTaxiMinutes;
                                    if (diff > 0) return (
                                        <span className="bg-gray-100 text-gray-500 text-xs font-black px-2.5 py-1 rounded-full border border-gray-200">
                                            택시보다 +{diff}분
                                        </span>
                                    );
                                    if (diff < 0) return (
                                        <span className="bg-brandMint/10 text-brandMint text-xs font-black px-2.5 py-1 rounded-full border border-brandMint/20">
                                            택시보다 -{Math.abs(diff)}분 빠름
                                        </span>
                                    );
                                    return null;
                                })()}
                            </div>

                            {/* 택시 탑승 명분 메시지 */}
                            {route.taxiJustification && (
                                <div className={`rounded-xl px-3.5 py-2.5 mb-4 flex items-start gap-2 ${route.timeMode === 'night' ? 'bg-indigo-50 border border-indigo-100' : 'bg-amber-50 border border-amber-100'}`}>
                                    <span className="text-base shrink-0 mt-0.5">{route.timeMode === 'night' ? '🌙' : '💡'}</span>
                                    <p className={`text-xs font-bold leading-relaxed ${route.timeMode === 'night' ? 'text-indigo-700' : 'text-amber-700'}`}>
                                        {route.taxiJustification}
                                    </p>
                                </div>
                            )}

                            {/* 수단별 소요시간 바 */}
                            <div className="flex items-stretch rounded-xl overflow-hidden gap-px mb-4">
                                {route.segments.map((seg, idx) => {
                                    const isSubway = seg.type === 'subway';
                                    const isBus = seg.type === 'bus';
                                    const isTaxi = seg.type === 'taxi';
                                    const icon = isSubway ? '🚇' : isBus ? '🚌' : isTaxi ? '🚕' : '🚶';
                                    const showLabel = seg.durationMinutes > 0;
                                    const isWalk = seg.type === 'walk';

                                    const getSubwayColorLocal = (name: string): string => {
                                        const n = name || '';
                                        if (n.includes('1호선')) return '#0052A4';
                                        if (n.includes('2호선')) return '#00A84D';
                                        if (n.includes('3호선')) return '#EF7C1C';
                                        if (n.includes('4호선')) return '#00A4E3';
                                        if (n.includes('5호선')) return '#996CAC';
                                        if (n.includes('6호선')) return '#CD7C2F';
                                        if (n.includes('7호선')) return '#747F00';
                                        if (n.includes('8호선')) return '#E6186C';
                                        if (n.includes('9호선')) return '#BDB092';
                                        if (n.includes('신분당')) return '#D31145';
                                        if (n.includes('분당') || n.includes('수인')) return '#F5A200';
                                        if (n.includes('경의') || n.includes('중앙')) return '#77C4A3';
                                        if (n.includes('경춘')) return '#0C8E72';
                                        if (n.includes('경강') || n.includes('공항')) return '#0065B3';
                                        if (n.includes('GTX')) return '#9C4EA8';
                                        if (n.includes('용인')) return '#74C043';
                                        if (n.includes('의정부')) return '#C9AB8B';
                                        if (n.includes('인천1')) return '#7CA8D5';
                                        if (n.includes('인천2')) return '#F5A200';
                                        if (n.includes('우이')) return '#B0CE18';
                                        if (n.includes('서해')) return '#8FC31F';
                                        return '#6B7280';
                                    };

                                    const bgColor = isSubway
                                        ? getSubwayColorLocal(seg.lineName || '')
                                        : isBus ? '#3B82F6' : isTaxi ? '#F97316' : '#D1D5DB';
                                    const textColor = isWalk ? '#6B7280' : '#ffffff';
                                    // 버스/지하철은 노선번호(예: "150", "1호선")를 바로 보여줘서
                                    // 바만 봐도 뭘 타야 하는지 알 수 있게 함
                                    const routeLabel = (isBus || isSubway) ? (seg.lineName || '').replace(/^수도권/, '') : '';

                                    return (
                                        <div
                                            key={idx}
                                            className="flex flex-col items-center justify-center gap-0.5 px-1 py-2 min-w-0 overflow-hidden"
                                            style={{ flex: Math.max(Math.sqrt(seg.durationMinutes) * 2, 4), backgroundColor: bgColor }}
                                        >
                                            <div className="flex items-center gap-0.5 min-w-0 max-w-full">
                                                <span className="text-xs leading-none shrink-0">{icon}</span>
                                                {routeLabel && (
                                                    <span className="text-[10px] font-black leading-none truncate" style={{ color: textColor }}>
                                                        {routeLabel}
                                                    </span>
                                                )}
                                            </div>
                                            {showLabel && (
                                                <span className="text-[9px] font-bold leading-none whitespace-nowrap overflow-hidden" style={{ color: textColor, opacity: 0.85 }}>
                                                    {seg.durationMinutes}분
                                                </span>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>

                            {/* 실시간 기반 출발 카운트다운 — 사용자가 특정 출발 시각으로 검색한
                                경우(filterDepartureTime)는 실시간(지금) 정보 대신 그 시각 기준으로 */}
                            <RouteCardCountdown
                                firstTransitSeg={firstTransitSeg}
                                walkMinutes={firstWalkMinutes}
                                routeIndex={index}
                                isScheduled={!!filterDepartureTime}
                            />
                        </div>

                        {/* 클릭 유도 힌트 */}
                        <div className="flex items-center justify-center gap-1 py-2.5 border-t border-gray-50 text-gray-400">
                            <span className="text-xs font-bold">상세 경로 보기</span>
                            <ChevronRight size={14} />
                        </div>
                    </div>
                );
            })}

            {/* 근처 장소 */}
            {nearbyPlaces.length > 0 && (
                <div className="pt-2">
                    <div className="flex items-center gap-2 mb-3">
                        <Beer className="text-brandYellow fill-brandYellow" size={20} />
                        <h3 className="text-lg font-black text-gray-800">아쉬우면 한잔 더? 🍻</h3>
                    </div>
                    <div className="flex overflow-x-auto gap-4 pb-4 -mx-4 px-4 snap-x hide-scrollbar">
                        {nearbyPlaces.slice(0, 3).map((place) => (
                            <div
                                key={place.id}
                                onClick={() => { setSelectedPlace(place); }}
                                className="min-w-[180px] w-[180px] bg-white rounded-2xl overflow-hidden border border-gray-200 shadow-sm snap-center active:scale-95 transition-transform"
                            >
                                <div className="h-24 bg-gray-200 relative">
                                    <img
                                        src={getSmartPlaceImage(place)}
                                        alt={place.name}
                                        className="w-full h-full object-cover"
                                        loading="lazy"
                                    />
                                    <div className="absolute top-2 right-2 bg-white/90 backdrop-blur-sm px-2 py-0.5 rounded-md text-[10px] font-bold text-gray-600">
                                        {place.closingTime || '🌙 심야'}
                                    </div>
                                </div>
                                <div className="p-3">
                                    <div className="flex justify-between items-start mb-1">
                                        <span className="text-[10px] font-bold bg-brandBlue/10 text-brandBlue px-2 py-0.5 rounded-full">{place.type}</span>
                                        {place.rating && (
                                            <div className="flex items-center gap-0.5">
                                                <Star size={10} className="text-brandYellow fill-brandYellow" />
                                                <span className="text-xs font-bold text-gray-700">{place.rating}</span>
                                            </div>
                                        )}
                                    </div>
                                    <h4 className="font-bold text-gray-800 text-sm truncate mb-0.5">{place.name}</h4>
                                    <p className="text-[10px] text-gray-400 line-clamp-1">{place.address}</p>
                                </div>
                            </div>
                        ))}
                        <div
                            onClick={() => setActiveTab('OPEN_NOW')}
                            className="min-w-[80px] flex flex-col items-center justify-center bg-gray-50 rounded-2xl border-2 border-dashed border-gray-200 text-gray-400 font-bold gap-2 cursor-pointer hover:bg-gray-100 transition-colors"
                        >
                            <div className="p-2 bg-white rounded-full shadow-sm">
                                <ArrowRight size={18} />
                            </div>
                            <span className="text-xs">더보기</span>
                        </div>
                    </div>
                </div>
            )}

        </div>

        {isNotiModalOpen && (
            <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-4">
                <div className="bg-white w-full max-w-sm rounded-[2rem] p-6 animate-float shadow-2xl relative">
                    <div className="flex justify-between items-center mb-6">
                        <div>
                            <h3 className="text-2xl font-black text-gray-800">몇 분 전에 알려드릴까요? ⏰</h3>
                            <p className="text-gray-400 text-sm font-bold">경로 출발 시간 기준으로 알려드려요!</p>
                        </div>
                        <button onClick={() => setIsNotiModalOpen(false)} className="p-2 bg-gray-100 rounded-full text-gray-500 hover:bg-gray-200">
                            <X size={20} />
                        </button>
                    </div>
                    
                    <div className="grid grid-cols-3 gap-3 mb-4">
                        {[5, 10, 15, 30, 60].map(min => (
                            <button
                                key={min}
                                onClick={() => handleSetNotification(min)}
                                className="py-4 rounded-2xl bg-blue-50 text-brandBlue font-black hover:bg-brandBlue hover:text-white transition-all text-lg active:scale-95"
                            >
                                {min === 60 ? '1시간' : `${min}분`}
                            </button>
                        ))}
                        <button
                            className={`py-4 rounded-2xl font-black transition-all text-lg active:scale-95 ${showCustomMinuteInput ? 'bg-brandBlue text-white' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'}`}
                             onClick={() => setShowCustomMinuteInput(true)}
                        >
                            직접설정
                        </button>
                    </div>
                    {showCustomMinuteInput && (
                        <div className="flex items-center gap-2 mb-4">
                            <input
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={999}
                                autoFocus
                                value={customMinuteInput}
                                onChange={(e) => setCustomMinuteInput(e.target.value)}
                                placeholder="몇 분 전?"
                                className="flex-1 min-w-0 px-4 py-3 rounded-2xl bg-gray-100 text-gray-800 font-black text-lg outline-none focus:ring-2 focus:ring-brandBlue"
                            />
                            <button
                                onClick={() => {
                                    const parsed = parseInt(customMinuteInput, 10);
                                    if (!Number.isFinite(parsed) || parsed <= 0) {
                                        alert('1분 이상의 숫자를 입력해주세요.');
                                        return;
                                    }
                                    handleSetNotification(parsed);
                                }}
                                className="shrink-0 px-5 py-3 rounded-2xl bg-brandBlue text-white font-black text-lg active:scale-95"
                            >
                                설정
                            </button>
                        </div>
                    )}
                    <div className="text-center">
                        <p className="text-xs text-brandPink font-bold bg-red-50 inline-block px-3 py-1 rounded-full">
                            ⚠️ 경로 출발 시간 기준 알림입니다.
                        </p>
                    </div>
                </div>
            </div>
        )}
        
        {selectedPlace && (
              <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 backdrop-blur-md">
                  <div className="bg-white text-gray-800 w-full max-w-sm rounded-[2.5rem] overflow-hidden relative shadow-2xl animate-float flex flex-col max-h-[80vh]">
                      
                      <div className="relative h-48 shrink-0">
                          <img 
                            src={getSmartPlaceImage(selectedPlace)} 
                            className="w-full h-full object-cover"
                            alt="Header"
                          />
                          <button 
                            onClick={() => setSelectedPlace(null)}
                            className="absolute top-4 right-4 p-2 bg-white/80 backdrop-blur-sm rounded-full text-gray-800 hover:bg-white transition-colors shadow-lg"
                        >
                            <X size={20} />
                        </button>
                      </div>

                      <div className="p-6 overflow-y-auto">
                          <div className="mb-6">
                               <div className="flex items-center gap-2 mb-2">
                                    <span className="bg-brandPink text-white text-xs font-black px-3 py-1 rounded-full">{selectedPlace.type}</span>
                                    {selectedPlace.rating && (
                                        <div className="flex items-center gap-1 text-yellow-500 font-bold bg-yellow-50 px-2 py-1 rounded-lg">
                                            <Star size={14} fill="currentColor"/>
                                            <span className="text-sm">{selectedPlace.rating}</span>
                                        </div>
                                    )}
                               </div>
                               <h2 className="text-3xl font-black text-gray-800 leading-tight">{selectedPlace.name}</h2>
                          </div>

                          <div className="space-y-5 mb-8">
                              <div className="flex items-start gap-4">
                                  <div className="p-3 bg-gray-50 rounded-2xl text-brandBlue">
                                      <MapPin size={20} />
                                  </div>
                                  <div>
                                      <p className="text-xs text-gray-400 font-bold mb-1">위치 ({selectedPlace.distance})</p>
                                      <p className="text-gray-700 font-bold leading-snug">{selectedPlace.address}</p>
                                  </div>
                              </div>
                              
                              <div className="flex items-start gap-4">
                                  <div className="p-3 bg-gray-50 rounded-2xl text-brandPink">
                                      <Clock size={20} />
                                  </div>
                                  <div>
                                      <p className="text-xs text-gray-400 font-bold mb-1">영업 시간</p>
                                      <p className="text-gray-700 font-bold">
                                          {selectedPlace.closingTime ? `${selectedPlace.closingTime}까지 영업` : '심야 영업 검색 결과 (정확한 시간은 매장에 확인해주세요)'}
                                      </p>
                                  </div>
                              </div>

                              {selectedPlace.representativeMenu && (
                                  <div className="flex items-start gap-4">
                                      <div className="p-3 bg-gray-50 rounded-2xl text-brandPurple">
                                          <Utensils size={20} />
                                      </div>
                                      <div>
                                          <p className="text-xs text-gray-400 font-bold mb-1">대표 메뉴</p>
                                          <p className="text-gray-700 font-bold">{selectedPlace.representativeMenu}</p>
                                      </div>
                                  </div>
                              )}

                              <div className="bg-blue-50 p-5 rounded-3xl border border-blue-100">
                                  <p className="text-brandBlue font-medium leading-relaxed">"{selectedPlace.description}"</p>
                              </div>
                          </div>

                          <button className="w-full bg-brandBlue text-white font-black py-4 rounded-2xl shadow-lg shadow-blue-200 hover:scale-[1.02] transition-transform flex items-center justify-center gap-2 text-lg">
                              <Navigation size={22} />
                              길찾기
                          </button>
                      </div>
                  </div>
              </div>
          )}

        {/* 필터 슬라이더 모달 */}
        {filterModalType && (() => {
            const isTaxi = filterModalType === 'taxi';
            const max = isTaxi ? 100000 : 60;
            const step = isTaxi ? 1000 : 1;
            const isUnlimited = isTaxi ? filterPickerTemp >= 100000 : filterPickerTemp >= 60;
            const displayValue = isUnlimited
                ? '제한없음'
                : isTaxi
                    ? `${filterPickerTemp.toLocaleString()}원`
                    : `${filterPickerTemp}분`;
            return (
                <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-center justify-center px-6"
                    onClick={() => setFilterModalType(null)}>
                    <div className="bg-white rounded-3xl p-6 w-full max-w-sm shadow-2xl"
                        onClick={(e: React.MouseEvent) => e.stopPropagation()}>
                        <h3 className="text-lg font-black text-gray-900 text-center mb-1">
                            {isTaxi ? '최대 택시비' : '최대 도보 시간'}
                        </h3>
                        {/* 현재 값 표시 */}
                        <div className="flex items-center justify-center my-6">
                            <span className={`text-4xl font-black tabular-nums ${isUnlimited ? 'text-gray-400' : 'text-brandBlue'}`}>
                                {displayValue}
                            </span>
                        </div>
                        {/* 슬라이더 */}
                        <div className="px-2 mb-2">
                            <input
                                type="range"
                                min={0}
                                max={max}
                                step={step}
                                value={filterPickerTemp >= max ? max : filterPickerTemp}
                                onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                                    const v = Number(e.target.value);
                                    setFilterPickerTemp(v >= max ? (isTaxi ? 99999 : 99) : v);
                                }}
                                className="w-full h-2 rounded-full appearance-none cursor-pointer accent-brandBlue"
                                style={{ background: `linear-gradient(to right, #3B82F6 ${((filterPickerTemp >= max ? max : filterPickerTemp) / max) * 100}%, #E5E7EB ${((filterPickerTemp >= max ? max : filterPickerTemp) / max) * 100}%)` }}
                            />
                        </div>
                        {/* 최솟값/최댓값 레이블 */}
                        <div className="flex justify-between px-2 mb-6">
                            <span className="text-xs font-bold text-gray-400">{isTaxi ? '0원' : '0분'}</span>
                            <span className="text-xs font-bold text-gray-400">제한없음</span>
                        </div>
                        <div className="flex gap-3">
                            <button
                                onClick={() => setFilterModalType(null)}
                                className="flex-1 py-3 rounded-2xl bg-gray-100 text-gray-600 font-black text-sm"
                            >취소</button>
                            <button
                                onClick={() => {
                                    if (isTaxi) setPendingFilters({ ...pendingFilters, maxTaxi: filterPickerTemp });
                                    else setPendingFilters({ ...pendingFilters, maxWalk: filterPickerTemp });
                                    setFilterModalType(null);
                                }}
                                className="flex-1 py-3 rounded-2xl bg-brandBlue text-white font-black text-sm shadow-md shadow-blue-200"
                            >확인</button>
                        </div>
                    </div>
                </div>
            );
        })()}
    </div>
  );

  // 카카오톡 공유 링크로 들어온 사람이 보는 화면 — 로그인/서버조회 없이 URL에 담긴 요약만 그대로 표시
  const renderSharedView = () => {
    if (!sharedSnapshot) return renderHome();
    const snap = sharedSnapshot;
    const segIcon = (t: string) => t === 'walk' ? <Footprints size={16} /> : t === 'bus' ? <Bus size={16} /> : t === 'subway' ? <Train size={16} /> : <Car size={16} />;

    const goToApp = () => {
      setSharedSnapshot(null);
      setAppState(AppState.HOME);
      window.history.replaceState(null, '', window.location.origin);
    };

    return (
      <div className="flex flex-col h-full bg-gray-50">
        <header className="px-6 py-5 flex items-center bg-white/80 backdrop-blur-md sticky top-0 z-20 shadow-sm">
          <h2 className="text-2xl font-black text-gray-800">공유된 경로 🚕</h2>
        </header>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          <div className="bg-white rounded-3xl shadow-lg border border-gray-100 p-6">
            <div className="flex items-center gap-2 text-gray-800 font-black text-lg mb-1">
              <span className="truncate">{snap.s}</span>
              <ArrowRight size={16} className="text-gray-300 shrink-0" />
              <span className="truncate">{snap.e}</span>
            </div>
            <p className="text-sm text-gray-400 font-bold mb-5">{snap.dep} 출발 · {snap.arr} 도착</p>

            <div className="flex items-center gap-4 text-gray-600 font-bold">
              <div className="flex items-center gap-1">
                <Clock size={18} className="text-brandBlue" />
                <span>{snap.dur}분</span>
              </div>
              <div className="flex items-center gap-1">
                <CreditCard size={18} className="text-brandPink" />
                <span>{snap.cost.toLocaleString()}원</span>
              </div>
              <span className="ml-auto bg-brandMint text-white text-xs font-black px-3 py-1 rounded-full">
                {snap.saved.toLocaleString()}원 절약
              </span>
            </div>
          </div>

          <div className="bg-white rounded-3xl shadow-lg border border-gray-100 p-6">
            <h3 className="font-black text-gray-800 mb-5">이동 경로</h3>
            <div className="relative border-l-4 border-gray-200 ml-4 space-y-6 py-2">
              {snap.segs.map((seg, i) => (
                <div key={i} className="relative pl-8">
                  <div className={`absolute -left-[11px] top-0 w-5 h-5 rounded-full border-4 border-white shadow-sm flex items-center justify-center
                    ${seg.t === 'walk' ? 'bg-gray-400' :
                      seg.t === 'bus' ? 'bg-brandBlue' :
                      seg.t === 'subway' ? 'bg-brandMint' :
                      seg.t === 'taxi' ? 'bg-orange-400' : 'bg-brandYellow'}`}
                  />
                  <div className={`p-4 rounded-2xl border ${seg.t === 'taxi' ? 'bg-orange-50 border-orange-100' : 'bg-gray-50 border-gray-100'}`}>
                    <div className="flex items-center gap-2 text-gray-500 mb-1">
                      {segIcon(seg.t)}
                      <span className="text-xs font-bold text-gray-400">{seg.d}분</span>
                    </div>
                    <p className="text-sm font-bold text-gray-800">{seg.i}</p>
                  </div>
                </div>
              ))}
              <div className="relative pl-8">
                <div className="absolute -left-[11px] top-0 w-5 h-5 rounded-full bg-gray-800 border-4 border-white shadow-sm" />
                <p className="font-black text-gray-800">도착! 🏠</p>
              </div>
            </div>
          </div>

          <button
            onClick={goToApp}
            className="w-full bg-brandBlue text-white font-black text-lg py-5 rounded-2xl shadow-lg shadow-blue-200 active:scale-95 transition-all"
          >
            나도 찐막차로 경로 찾기
          </button>
        </div>
      </div>
    );
  };

  const renderDetails = () => {
    if (!selectedRoute) return renderResults();

    return (
      <div className="flex flex-col h-full bg-gray-50">
        <header className="px-6 py-5 flex items-center bg-white/80 backdrop-blur-md sticky top-0 z-20 shadow-sm">
          <button onClick={handleBack} className="p-2 -ml-2 text-gray-400 hover:text-gray-800 rounded-full hover:bg-gray-100 transition-colors">
            <ChevronLeft className="w-8 h-8" />
          </button>
          <h2 className="ml-2 text-2xl font-black text-gray-800">상세 경로 🧐</h2>
          <button
              onClick={handleShareRoute}
              className="ml-auto p-2 -mr-2 text-gray-400 hover:text-gray-800 rounded-full hover:bg-gray-100 transition-colors"
              aria-label="카카오톡으로 공유하기"
          >
              <Share2 className="w-6 h-6" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto pb-6 space-y-6">
          <div className="bg-white rounded-b-[2.5rem] shadow-lg border-b border-gray-100 overflow-hidden">
             
             {/* Map at the top of details, taking full width */}
             <div className="w-full relative shadow-inner z-0 border-b border-gray-100">
                 <RouteMap route={selectedRoute} height="40vh" />
             </div>

             <div className="p-6">
                 <div className="flex justify-between items-start mb-2 mt-2">
                     <h3 className="text-2xl font-black text-gray-800 leading-tight">{selectedRoute.name}</h3>
                     <span className="bg-brandMint text-white text-xs font-black px-3 py-1 rounded-full whitespace-nowrap">
                        {selectedRoute.savedAmount.toLocaleString()}원 절약
                     </span>
                 </div>
                 {selectedRoute.comparisonNote && (
                     <p className="text-[11px] font-bold text-gray-400 mb-4">{selectedRoute.comparisonNote}</p>
                 )}
                 <div className="flex items-center gap-4 text-gray-600 font-bold mb-6">
                     <div className="flex items-center gap-1">
                         <Clock size={18} className="text-brandBlue"/>
                         <span>{selectedRoute.totalDuration}분</span>
                     </div>
                     <div className="flex items-center gap-1">
                         <CreditCard size={18} className="text-brandPink"/>
                         <span>{selectedRoute.hybridTotalCost.toLocaleString()}원</span>
                     </div>
                 </div>

                 <div className="mt-4 bg-gray-50 p-4 rounded-3xl border border-gray-100">
                     <CostChart taxiCost={fullTaxiCost} hybridCost={selectedRoute.hybridTotalCost} />
                 </div>
             </div>
          </div>

          <div className="space-y-4 px-6">
              <h4 className="text-lg font-black text-gray-800 ml-2">이동 경로</h4>
              <div className="relative border-l-4 border-gray-200 ml-4 space-y-8 py-2">
                  {selectedRoute.segments.map((segment, idx) => (
                      <div key={idx} className="relative pl-8">
                          <div className={`absolute -left-[11px] top-0 w-5 h-5 rounded-full border-4 border-white shadow-sm flex items-center justify-center
                              ${segment.type === 'walk' ? 'bg-gray-400' :
                                segment.type === 'bus' ? 'bg-brandBlue' :
                                segment.type === 'subway' ? 'bg-brandMint' :
                                segment.type === 'taxi' ? 'bg-orange-400' : 'bg-brandYellow'}`}
                          >
                          </div>

                          <div className={`p-5 rounded-2xl shadow-sm border ${segment.type === 'taxi' ? 'bg-orange-50 border-orange-100' : 'bg-white border-gray-100'}`}>
                              <div className="flex justify-between items-start mb-2">
                                  <span className={`text-[10px] font-black px-2 py-0.5 rounded-full uppercase
                                      ${segment.type === 'walk' ? 'bg-gray-100 text-gray-500' :
                                        segment.type === 'bus' ? 'bg-blue-50 text-brandBlue' :
                                        segment.type === 'subway' ? 'bg-green-50 text-brandMint' :
                                        segment.type === 'taxi' ? 'bg-orange-100 text-orange-600' : 'bg-yellow-50 text-yellow-600'}`}>
                                      {segment.type === 'taxi' ? '🚕 택시' :
                                       segment.type === 'walk' ? '🚶 도보' :
                                       segment.type === 'bus' ? `🚌 ${segment.lineName || '버스'}` :
                                       segment.type === 'subway' ? `🚇 ${segment.lineName || '지하철'}` :
                                       segment.lineName || segment.type}
                                  </span>
                                  <span className="text-xs font-bold text-gray-400">{segment.durationMinutes}분</span>
                              </div>
                              <p className="text-gray-800 font-bold text-lg mb-1">{segment.instruction}</p>
                              {segment.alightInstruction && (
                                  <p className="text-gray-500 font-bold text-sm mt-1 flex items-center gap-1">
                                      <span className="text-gray-400">↓</span>
                                      {segment.alightInstruction}
                                  </p>
                              )}
                              {segment.type === 'taxi' && segment.cost > 0 && (
                                  <p className="text-sm text-orange-500 font-black mt-2">예상 택시비 약 {segment.cost.toLocaleString()}원</p>
                              )}
                              {segment.type === 'subway' && segment.startName && (
                                  <RealTimeArrival
                                    type={segment.type}
                                    stationName={segment.startName}
                                    lineName={segment.lineName}
                                    endName={segment.endName}
                                    wayCode={segment.wayCode}
                                    wayName={segment.wayName}
                                    nextStationName={segment.nextStationName}
                                  />
                              )}
                              {segment.type === 'bus' && segment.startName && (
                                  <RealTimeArrival
                                    type={segment.type}
                                    stationName={segment.startName}
                                    lineName={segment.lineName}
                                    lat={segment.path?.[0]?.lat}
                                    lon={segment.path?.[0]?.lng}
                                  />
                              )}
                          </div>
                      </div>
                  ))}
                  
                  <div className="relative pl-8">
                      <div className="absolute -left-[11px] top-0 w-5 h-5 rounded-full bg-gray-800 border-4 border-white shadow-sm"></div>
                      <p className="font-black text-gray-800 text-lg">도착! 🏠</p>
                  </div>
              </div>
          </div>
          
           <button
                onClick={() => setShowTaxiSelector(true)}
                className="w-full bg-gray-900 text-white font-black text-xl py-5 rounded-2xl shadow-lg hover:brightness-110 active:scale-95 transition-all flex items-center justify-center gap-2"
           >
                <Car size={24} />
                <span>택시 호출하기</span>
           </button>

           {/* 택시 앱 선택 시트 */}
           {showTaxiSelector && (
               <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-end" onClick={() => setShowTaxiSelector(false)}>
                   <div className="bg-white w-full rounded-t-[2rem] p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
                       <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-5" />
                       <p className="text-lg font-black text-gray-800 mb-1">택시 앱 선택</p>
                       <p className="text-xs text-gray-400 font-medium mb-5">앱이 설치되어 있으면 바로 열립니다</p>
                       <div className="space-y-3">
                           <button
                               onClick={() => openTaxiApp('kakao')}
                               className="w-full flex items-center gap-4 bg-[#FEE500] rounded-2xl px-5 py-4 active:scale-[0.98] transition-transform"
                           >
                               <div className="w-11 h-11 rounded-xl bg-black/10 flex items-center justify-center shrink-0 text-xl font-black text-gray-900">T</div>
                               <div className="flex-1 text-left">
                                   <p className="font-black text-gray-900">카카오T</p>
                                   <p className="text-xs text-gray-700 font-medium">카카오모빌리티</p>
                               </div>
                               <ChevronRight size={18} className="text-gray-600 shrink-0" />
                           </button>
                           <button
                               onClick={() => openTaxiApp('ut')}
                               className="w-full flex items-center gap-4 bg-black rounded-2xl px-5 py-4 active:scale-[0.98] transition-transform"
                           >
                               <div className="w-11 h-11 rounded-xl bg-white/10 flex items-center justify-center shrink-0 text-xl font-black text-white">U</div>
                               <div className="flex-1 text-left">
                                   <p className="font-black text-white">Uber Taxi</p>
                                   <p className="text-xs text-gray-400 font-medium">우버 (구 우티)</p>
                               </div>
                               <ChevronRight size={18} className="text-white/70 shrink-0" />
                           </button>
                       </div>
                       <button onClick={() => setShowTaxiSelector(false)} className="w-full mt-4 py-4 text-gray-400 font-bold text-sm">취소</button>
                   </div>
               </div>
           )}
        </div>

        {!isCommuting && (
            <div className="px-6 py-4 bg-white/90 backdrop-blur-md border-t border-gray-100 shadow-[0_-4px_16px_rgba(0,0,0,0.04)]">
                <button
                     onClick={() => requireLogin(handleStartCommute)}
                     className="w-full bg-brandMint text-white font-black text-xl py-5 rounded-2xl shadow-lg shadow-mint-200 hover:brightness-105 active:scale-95 transition-all flex items-center justify-center gap-2"
                >
                     <Navigation size={22} />
                     <span>이 경로로 귀가하기</span>
                </button>
            </div>
        )}
      </div>
    );
  };

  const renderLdtDetailPage = () => {
    if (!ldtResult) return renderResults();
    const baseMs = ldtResult.latestDepartureMs || Date.now();
    return (
      <div className="flex flex-col h-full bg-gray-50">
        <header className="px-4 py-3 flex items-center gap-2 bg-gradient-to-r from-[#1a1a2e] to-[#0f3460] sticky top-0 z-20 shadow-sm">
          <button onClick={handleBack} className="p-2 -ml-1 text-white/60 hover:text-white rounded-full hover:bg-white/10 transition-colors shrink-0">
            <ChevronLeft className="w-6 h-6" />
          </button>
          <div className="flex-1 min-w-0">
            <p className="text-[10px] text-white/50 font-black uppercase tracking-widest">오늘의 찐막차</p>
            <h2 className="text-xl font-black text-white">{ldtResult.latestDepartureTime} 출발</h2>
          </div>
          <div className="text-right shrink-0">
            <p className="text-[10px] text-white/50 font-bold">남은 시간</p>
            <p className="text-sm font-black text-white">
              {ldtResult.remainingMinutes > 0
                ? `${ldtResult.remainingMinutes >= 60 ? `${Math.floor(ldtResult.remainingMinutes / 60)}h ${ldtResult.remainingMinutes % 60}m` : `${ldtResult.remainingMinutes}분`}`
                : '시간 지남'}
            </p>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {ldtRoutesLoading && (
            <div className="flex flex-col items-center justify-center gap-3 py-16">
              <div className="w-8 h-8 border-2 border-gray-200 border-t-brandBlue rounded-full animate-spin" />
              <span className="text-gray-400 text-sm font-bold">막차 경로 불러오는 중...</span>
            </div>
          )}
          {!ldtRoutesLoading && ldtRoutes && ldtRoutes.length > 0 && ldtRoutes.map((route: HybridRoute, index: number) => {
            const accentColors = ['#3B82F6', '#06D6A0', '#8B5CF6'];
            const accent = accentColors[index] || '#3B82F6';
            const arrDate = new Date(baseMs + route.totalDuration * 60000);
            const arrH = arrDate.getHours();
            const arrM = arrDate.getMinutes();
            const arrStr = `${arrH < 12 ? '오전' : '오후'} ${arrH === 0 ? 12 : arrH > 12 ? arrH - 12 : arrH}:${arrM.toString().padStart(2, '0')}`;
            const durStr = route.totalDuration >= 60
              ? `${Math.floor(route.totalDuration / 60)}시간 ${route.totalDuration % 60 > 0 ? `${route.totalDuration % 60}분` : ''}`
              : `${route.totalDuration}분`;
            return (
              <div key={route.id}
                onClick={() => handleSelectRoute(route)}
                className="bg-white rounded-[2rem] overflow-hidden border-l-4 border border-gray-100 cursor-pointer shadow-lg hover:shadow-xl hover:-translate-y-0.5 transition-all"
                style={{ borderLeftColor: accent }}>
                <div className="p-5">
                  <div className="flex items-center gap-2 flex-wrap mb-2">
                    <span className="text-white text-[11px] font-black px-3 py-1 rounded-full shadow-sm" style={{ backgroundColor: accent }}>
                      {route.routeLabel ?? `막차 ${index + 1}`}
                    </span>
                    {route.timeSavedByTaxi != null && route.timeSavedByTaxi > 0 && (
                      <span className="text-[11px] font-black px-2.5 py-1 rounded-full bg-orange-100 text-orange-500 border border-orange-200">🚕 {route.timeSavedByTaxi}분 단축</span>
                    )}
                    <span className="text-xs font-bold text-gray-400">🚏 {route.transferPoint}</span>
                  </div>
                  {route.comparisonNote && (
                    <p className="text-[11px] font-bold text-gray-400 mb-3">{route.comparisonNote}</p>
                  )}
                  <div className="flex items-end justify-between mb-3">
                    <div>
                      <p className="text-[10px] text-gray-400 font-bold mb-0.5">총 소요시간</p>
                      <p className="text-3xl font-black text-gray-900">{durStr}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] text-gray-400 font-bold mb-0.5">도착 예정</p>
                      <p className="text-lg font-black text-gray-700">{arrStr}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 mb-4">
                    <span className="text-base font-black text-gray-800">{route.hybridTotalCost.toLocaleString()}원</span>
                    {route.taxiWalkCost > 0 && (
                      <span className="bg-orange-50 text-orange-500 text-xs font-black px-2.5 py-1 rounded-full border border-orange-200">
                        🚕 택시 {route.taxiWalkCost.toLocaleString()}원 포함
                      </span>
                    )}
                    <span className="bg-brandMint/10 text-brandMint text-xs font-black px-2.5 py-1 rounded-full border border-brandMint/20">
                      택시 대비 -{route.savedAmount.toLocaleString()}원
                    </span>
                    {route.fullTaxiMinutes != null && (() => {
                      const diff = route.totalDuration - route.fullTaxiMinutes;
                      if (diff > 0) return (
                        <span className="bg-gray-100 text-gray-500 text-xs font-black px-2.5 py-1 rounded-full border border-gray-200">
                          택시보다 +{diff}분
                        </span>
                      );
                      if (diff < 0) return (
                        <span className="bg-brandMint/10 text-brandMint text-xs font-black px-2.5 py-1 rounded-full border border-brandMint/20">
                          택시보다 -{Math.abs(diff)}분 빠름
                        </span>
                      );
                      return null;
                    })()}
                  </div>
                  <div className="flex items-stretch rounded-xl overflow-hidden gap-px">
                    {route.segments.map((seg, idx) => {
                      const isSubway = seg.type === 'subway';
                      const isBus = seg.type === 'bus';
                      const isTaxi = seg.type === 'taxi';
                      const icon = isSubway ? '🚇' : isBus ? '🚌' : isTaxi ? '🚕' : '🚶';
                      const bgColor = isSubway ? '#0052A4' : isBus ? '#3B82F6' : isTaxi ? '#F97316' : '#D1D5DB';
                      const textColor = seg.type === 'walk' ? '#6B7280' : '#ffffff';
                      return (
                        <div key={idx} className="flex flex-row items-center justify-start gap-0.5 px-1.5 py-2"
                          style={{ flex: Math.max(seg.durationMinutes, 3), backgroundColor: bgColor }}>
                          <span className="text-xs leading-none shrink-0">{icon}</span>
                          {seg.durationMinutes >= 4 && (
                            <span className="text-[10px] font-black whitespace-nowrap" style={{ color: textColor }}>{seg.durationMinutes}분</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
          {!ldtRoutesLoading && (!ldtRoutes || ldtRoutes.length === 0) && (
            <div className="flex flex-col items-center justify-center py-16 gap-3">
              <p className="text-4xl">🌙</p>
              <p className="text-gray-500 font-black text-base">경로 정보를 불러올 수 없어요</p>
              <p className="text-gray-400 text-xs font-bold text-center">해당 시각의 대중교통 경로가<br/>존재하지 않을 수 있어요</p>
            </div>
          )}
          <p className="text-gray-400 text-[10px] text-center pb-4">ODsay 시간표 기준 · 실제 운행 상황에 따라 다를 수 있어요</p>
        </div>
      </div>
    );
  };

  const renderContent = () => {
      // Priority Check for Open Now Tab content
      if (activeTab === 'OPEN_NOW') return renderOpenNow();

      switch(appState) {
          case AppState.HOME: return renderHome();
          case AppState.SEARCHING: return renderLoading();
          case AppState.RESULTS: return renderResults();
          case AppState.DETAILS: return renderDetails();
          case AppState.LDT_DETAIL: return renderLdtDetailPage();
          case AppState.SHARED_VIEW: return renderSharedView();
          default: return renderHome();
      }
  };

  return (
    // 네이티브 iOS는 웹뷰가 상태바/홈 인디케이터 영역까지 채워서 상단 바 버튼이 시계·노치와
    // 겹쳐 눌리기 어려웠음 — 안전 영역만큼 여백(웹/안드로이드는 0이라 영향 없음)
    <div
      className="max-w-md mx-auto h-screen bg-white text-gray-800 font-sans overflow-hidden shadow-2xl relative flex flex-col"
      style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
       {/* 앱으로 보기 유도 배너 */}
       {showAppBanner && !showSplash && (
         <div className="shrink-0 z-[97] bg-gray-900 text-white px-4 py-3 flex items-center gap-3">
           <img src="/icons/icon-512.png" alt="찐막차" className="w-9 h-9 rounded-xl shrink-0" />
           <div className="flex-1 min-w-0">
             <p className="text-sm font-black truncate">앱으로 더 편하게 보기</p>
             <p className="text-[11px] text-gray-300 truncate">막차 알림, 빠른 실행까지 한번에</p>
           </div>
           <a
             href="/download"
             className="shrink-0 bg-brandBlue text-white text-xs font-black px-3.5 py-2 rounded-full active:scale-95 transition-transform"
           >
             열기
           </a>
           <button
             onClick={dismissAppBanner}
             aria-label="닫기"
             className="shrink-0 p-1 text-gray-400 hover:text-white"
           >
             <X size={18} />
           </button>
         </div>
       )}

       {/* 첫 사용자 온보딩 */}
       {showOnboarding && !showSplash && (
         <div className="absolute inset-0 z-[96] bg-black/50 backdrop-blur-sm flex items-end justify-center animate-in fade-in duration-200">
           <div className="relative bg-white w-full rounded-t-[2rem] p-7 shadow-2xl animate-in slide-in-from-bottom-4 duration-300">
             <button
               onClick={dismissOnboarding}
               className="absolute top-5 right-5 text-gray-300 hover:text-gray-500 text-xs font-bold"
             >
               건너뛰기
             </button>

             <div className="flex justify-center items-center gap-3 mb-5 mt-2">
               {ONBOARDING_SLIDES[onboardingStep].emojis.map((e, i) => (
                 <React.Fragment key={i}>
                   {i > 0 && <span className="text-xl font-black text-gray-300">+</span>}
                   <div className="w-16 h-16 rounded-3xl bg-blue-50 flex items-center justify-center text-3xl shadow-sm">
                     {e}
                   </div>
                 </React.Fragment>
               ))}
             </div>
             <p className="text-center text-xl font-black text-gray-800 mb-2">{ONBOARDING_SLIDES[onboardingStep].title}</p>
             <p className="text-center text-sm text-gray-500 font-medium leading-relaxed mb-6 whitespace-pre-line">
               {ONBOARDING_SLIDES[onboardingStep].desc}
             </p>

             <div className="flex items-center justify-center gap-1.5 mb-6">
               {ONBOARDING_SLIDES.map((_, i) => (
                 <div key={i} className={`h-1.5 rounded-full transition-all ${i === onboardingStep ? 'w-6 bg-brandBlue' : 'w-1.5 bg-gray-200'}`} />
               ))}
             </div>

             <button
               onClick={() => {
                 if (onboardingStep < ONBOARDING_SLIDES.length - 1) setOnboardingStep(s => s + 1);
                 else dismissOnboarding();
               }}
               className="w-full bg-brandBlue text-white font-black text-base py-4 rounded-2xl shadow-lg shadow-blue-200 active:scale-[0.98] transition-transform"
             >
               {onboardingStep < ONBOARDING_SLIDES.length - 1 ? '다음' : '시작하기 🚀'}
             </button>
           </div>
         </div>
       )}
       <div className="flex-1 overflow-hidden relative">
            {renderContent()}
       </div>

       {/* 내 정보 오버레이 — 실제 로그인(loginProvider)한 경우에만 진입 허용 */}
       {activeTab === 'MY_PAGE' && (
           <div
               className="absolute inset-0 z-[80] animate-in slide-in-from-right-full duration-300"
               style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
           >
               {loginProvider ? renderMyPage() : (
                   <div className="flex flex-col h-full bg-white">
                       <header className="px-5 py-4 flex items-center gap-2">
                           <button onClick={() => setActiveTab('SEARCH')} className="p-2 -ml-2 text-gray-500 hover:bg-gray-100 rounded-full transition-colors">
                               <ChevronLeft size={24} />
                           </button>
                           <h2 className="text-xl font-black text-gray-800">내 정보</h2>
                       </header>
                       <div className="flex-1 flex flex-col items-center justify-center px-8 -mt-10">
                           <img src="/icons/icon-512.png" alt="찐막차" className="w-16 h-16 rounded-2xl shadow-lg shadow-blue-200 mb-5" />
                           <p className="text-center text-lg font-black text-gray-800 mb-2">로그인이 필요해요</p>
                           <p className="text-center text-sm text-gray-400 font-medium leading-relaxed mb-7">
                               로그인하면 즐겨찾기·절약 기록 등<br/>내 정보를 확인할 수 있어요
                           </p>
                           <button
                               onClick={() => setShowLoginOverlay(true)}
                               className="w-full bg-brandBlue text-white font-black text-lg py-4 rounded-2xl shadow-lg shadow-blue-200 active:scale-[0.98] transition-transform"
                           >
                               로그인하기
                           </button>
                       </div>
                   </div>
               )}
           </div>
       )}

       {/* 귀가 중 — 어느 화면에 있어도 계속 떠있는 카운트다운 (접기 가능) */}
       {isCommuting && commutingRoute && (
           commutingCollapsed ? (
               <button
                   onClick={() => setCommutingCollapsed(false)}
                   className="absolute bottom-24 right-4 z-[82] w-14 h-14 rounded-full bg-brandMint text-white shadow-2xl flex items-center justify-center text-2xl animate-pulse"
                   aria-label="귀가 중 카운트다운 펼치기"
               >
                   🏃
               </button>
           ) : (
               <div
                   className="absolute top-0 left-0 right-0 z-[82] p-3 animate-in slide-in-from-top-4 duration-300"
                   style={{ paddingTop: 'calc(0.75rem + env(safe-area-inset-top))' }}
               >
                   <div className="bg-white rounded-2xl shadow-2xl border border-gray-100 p-3" onClick={handleReturnToCommute}>
                       <div className="flex items-center justify-between mb-2 px-1">
                           <span className="inline-flex items-center gap-1.5 bg-brandMint/10 text-brandMint text-[11px] font-black px-2.5 py-1 rounded-full">
                               🏃 귀가 중 · {commutingRoute.name}
                           </span>
                           <div className="flex items-center gap-3 shrink-0">
                               <button
                                   onClick={(e) => { e.stopPropagation(); handleEndCommute(); }}
                                   className="text-[11px] font-bold text-gray-400 hover:text-gray-600"
                               >
                                   도착했어요 🏠
                               </button>
                               <button
                                   onClick={(e) => { e.stopPropagation(); setCommutingCollapsed(true); }}
                                   className="text-gray-300 hover:text-gray-500"
                                   aria-label="접기"
                               >
                                   <ChevronDown size={16} />
                               </button>
                           </div>
                       </div>
                       <RouteCardCountdown
                           firstTransitSeg={commutingRoute.segments.find(s => s.type !== 'walk')}
                           walkMinutes={commutingRoute.walkMinutes}
                           routeIndex={0}
                           onUpdate={handleCommuteCountdownUpdate}
                       />
                   </div>
               </div>
           )
       )}

       {/* 로그인 유도 팝업 */}
       {showLoginPrompt && (
           <div className="absolute inset-0 z-[90] bg-black/50 backdrop-blur-sm flex items-end justify-center animate-in fade-in duration-200"
               onClick={() => setShowLoginPrompt(false)}>
               <div className="bg-white w-full rounded-t-[2rem] p-7 shadow-2xl animate-in slide-in-from-bottom-4 duration-300"
                   onClick={e => e.stopPropagation()}>
                   <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-6" />
                   {/* 아이콘 */}
                   <div className="flex justify-center mb-4">
                       <img src="/icons/icon-512.png" alt="찐막차" className="w-16 h-16 rounded-2xl shadow-lg shadow-blue-200" />
                   </div>
                   <p className="text-center text-xl font-black text-gray-800 leading-snug mb-2">
                       오늘 더 오래 놀고<br/>더 싸게 귀가하세요 🍻
                   </p>
                   <p className="text-center text-sm text-gray-400 font-medium leading-relaxed mb-7">
                       로그인하고 찐막차의 스마트 귀가 경로를<br/>지금 바로 검색해보세요!
                   </p>
                   <button
                       onClick={() => { setShowLoginPrompt(false); setShowLoginOverlay(true); }}
                       className="w-full bg-brandBlue text-white font-black text-lg py-4 rounded-2xl shadow-lg shadow-blue-200 active:scale-[0.98] transition-transform"
                   >
                       로그인하기
                   </button>
                   <button
                       onClick={() => setShowLoginPrompt(false)}
                       className="w-full mt-3 py-3 text-gray-400 font-bold text-sm"
                   >
                       나중에 할게요
                   </button>
               </div>
           </div>
       )}


       {/* 절약금액 기록 토스트 */}
       {savingsToast && (
         <div className="absolute bottom-24 left-0 right-0 z-[85] p-4 animate-in slide-in-from-bottom-4 duration-300 pointer-events-none">
           <div className="bg-white rounded-2xl shadow-2xl border border-gray-100 p-4 flex items-center gap-3">
             <div className="w-11 h-11 rounded-2xl bg-brandMint/10 flex items-center justify-center shrink-0 text-xl">
               {savingsToast.duplicate ? '🚶' : '🎉'}
             </div>
             <div className="flex-1 min-w-0">
               {savingsToast.duplicate ? (
                 <p className="font-black text-gray-800 text-sm">이미 기록된 여정이에요</p>
               ) : (
                 <>
                   <p className="font-black text-gray-800 text-sm">{savingsToast.amount.toLocaleString()}원 절약 확정!</p>
                   <p className="text-xs text-gray-400 leading-tight mt-0.5">이번 달 총 {monthlySavings.toLocaleString()}원 절약했어요</p>
                 </>
               )}
             </div>
           </div>
         </div>
       )}

       {/* 로그인 오버레이 */}
       {showLoginOverlay && (
           <div
               className="absolute inset-0 z-[90] animate-in slide-in-from-bottom-full duration-300"
               style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
           >
               <div className="h-full relative">
                   {renderLogin()}
                   <button
                       onClick={() => setShowLoginOverlay(false)}
                       className="absolute top-5 right-5 z-10 w-9 h-9 bg-white/80 backdrop-blur-sm rounded-full flex items-center justify-center shadow-md hover:bg-white transition-colors"
                   >
                       <X size={18} className="text-gray-600" />
                   </button>
               </div>
           </div>
       )}
    </div>
  );
};

export default App;