/**
 * 가상 사무실 전용 페이지 (/office).
 *
 * 홈페이지·관리자 메뉴를 거치지 않고 바로 3D 사무실을 연다.
 * - 최고관리자로 로그인하면 실제 자문사 급여 데이터로 근무한다.
 * - 로그인하지 않으면 예시 데이터로 바로 사무실이 열린다.
 *   (실제 급여·근로자 정보는 로그인 없이 절대 보여주지 않는다.)
 */
import React, { useEffect, useState } from 'react';
import { Home, LogIn, LogOut } from 'lucide-react';
import { useAuth } from '../../../contexts/AuthContext';
import { firmService } from '../../../services/firmService';
import { Company } from '../../../types';
import { LoginModal } from '../../auth/LoginModal';
import { ErrorBoundary } from '../../common/ErrorBoundary';
import { VirtualOfficeView } from './VirtualOfficeView';
import { DEMO_COMPANIES, demoDataSource } from './demoData';

const Shell: React.FC<{ badge: React.ReactNode; actions: React.ReactNode; children: React.ReactNode }> = ({
  badge,
  actions,
  children,
}) => (
  <div className="nine-ui min-h-screen bg-slate-50 text-slate-800 font-[Pretendard,sans-serif]">
    <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3">
        <a href="/" className="flex items-center gap-2" aria-label="노무법인 나인 홈으로">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-white">9</span>
          <span className="text-sm font-bold text-slate-900">노무법인 나인</span>
        </a>
        <span className="text-slate-300">/</span>
        <span className="text-sm font-semibold text-slate-700">가상 사무실</span>
        {badge}
        <div className="ml-auto flex items-center gap-2">{actions}</div>
      </div>
    </header>
    <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
  </div>
);

const btn = 'flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition';

export const OfficePage: React.FC = () => {
  const { currentUser, userProfile, loading, logout } = useAuth();
  const [loginOpen, setLoginOpen] = useState(false);
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [loadError, setLoadError] = useState('');

  const isAdmin = !!currentUser && userProfile?.role === 'ADMIN';

  useEffect(() => {
    document.title = '노무법인 나인 가상 사무실';
  }, []);

  useEffect(() => {
    if (!isAdmin) {
      setCompanies(null);
      return;
    }
    let cancelled = false;
    firmService
      .getAllCompanies()
      .then((list) => !cancelled && setCompanies(list))
      .catch((err) => {
        console.error('가상 사무실: 자문사 목록 로딩 실패', err);
        if (!cancelled) setLoadError('자문사 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
      });
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  const homeLink = (
    <a href="/" className={`${btn} border border-slate-200 text-slate-700 hover:bg-slate-50`}>
      <Home className="h-3.5 w-3.5" /> 홈페이지
    </a>
  );
  const loginModal = (
    <LoginModal
      isOpen={loginOpen}
      onClose={() => setLoginOpen(false)}
      onOpenRegister={() => setLoginOpen(false)}
      onSuccess={() => setLoginOpen(false)}
    />
  );

  if (loading) {
    return (
      <Shell badge={null} actions={null}>
        <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-xs text-slate-500">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-slate-300 border-t-slate-800" />
          사무실 문을 여는 중입니다…
        </div>
      </Shell>
    );
  }

  // 최고관리자: 실제 데이터로 근무
  if (isAdmin) {
    return (
      <Shell
        badge={
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
            실제 업무
          </span>
        }
        actions={
          <>
            <span className="hidden text-xs text-slate-500 sm:inline">{userProfile?.displayName}</span>
            {homeLink}
            <button onClick={() => logout()} className={`${btn} border border-slate-200 text-slate-700 hover:bg-slate-50`}>
              <LogOut className="h-3.5 w-3.5" /> 로그아웃
            </button>
          </>
        }
      >
        {loadError ? (
          <p className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{loadError}</p>
        ) : companies === null ? (
          <div className="flex min-h-[40vh] items-center justify-center text-xs text-slate-500">자문사 목록을 불러오는 중…</div>
        ) : (
          <ErrorBoundary fallbackTitle="가상 사무실 화면 로딩 오류">
            <VirtualOfficeView companies={companies} />
          </ErrorBoundary>
        )}
      </Shell>
    );
  }

  // 로그인 없이: 예시 데이터로 바로 사무실을 연다
  return (
    <Shell
      badge={
        <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
          예시 데이터 둘러보기
        </span>
      }
      actions={
        <>
          {homeLink}
          {currentUser ? (
            <button onClick={() => logout()} className={`${btn} border border-slate-200 text-slate-700 hover:bg-slate-50`}>
              <LogOut className="h-3.5 w-3.5" /> 로그아웃
            </button>
          ) : (
            <button onClick={() => setLoginOpen(true)} className={`${btn} bg-slate-900 text-white hover:bg-slate-800`}>
              <LogIn className="h-3.5 w-3.5" /> 관리자 로그인
            </button>
          )}
        </>
      }
    >
      <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
        지금 보이는 자문사·근로자·급여는 모두 예시입니다.
        {currentUser
          ? ' 이 계정은 최고관리자가 아니라 실제 자문사 자료는 열리지 않습니다.'
          : ' 실제 자문사 자료로 일하려면 오른쪽 위에서 관리자 로그인을 하세요.'}
      </p>
      <ErrorBoundary fallbackTitle="가상 사무실 화면 로딩 오류">
        <VirtualOfficeView companies={DEMO_COMPANIES} dataSource={demoDataSource} storageNamespace="demo" />
      </ErrorBoundary>
      {loginModal}
    </Shell>
  );
};

export default OfficePage;
