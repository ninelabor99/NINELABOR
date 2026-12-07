/**
 * 사업장별 급여 설정 저장소 (payroll_settings/{companyId}).
 *
 * Firestore 에 저장하는 것이 기본이다. 새 보안 규칙(firestore.rules 의
 * payroll_settings)이 아직 배포되지 않아 권한 오류가 나면, 이 브라우저에
 * 임시 저장하고 그 사실을 화면에 알린다. 예시(데모) 모드는 항상 브라우저에만 저장한다.
 */
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import { CompanyPaySettings, defaultSettings, sanitizeSettings } from './payrollCalc';

export type SettingsSource = 'cloud' | 'local';

const LOCAL_PREFIX = 'nine.payrollSettings.v1.';

function readLocal(companyId: string): CompanyPaySettings | null {
  try {
    const raw = localStorage.getItem(LOCAL_PREFIX + companyId);
    return raw ? (JSON.parse(raw) as CompanyPaySettings) : null;
  } catch {
    return null;
  }
}

function writeLocal(settings: CompanyPaySettings) {
  localStorage.setItem(LOCAL_PREFIX + settings.companyId, JSON.stringify(settings));
}

const isPermissionError = (err: unknown) =>
  /permission|insufficient|PERMISSION_DENIED/i.test(String((err as { code?: string })?.code || err));

export const payrollSettingsService = {
  async load(
    companyId: string,
    companyName: string,
    opts: { demo?: boolean; seed?: CompanyPaySettings } = {}
  ): Promise<{ settings: CompanyPaySettings; source: SettingsSource; exists: boolean }> {
    const local = readLocal(companyId);
    if (!opts.demo) {
      try {
        const snap = await getDoc(doc(db, 'payroll_settings', companyId));
        if (snap.exists()) {
          return { settings: sanitizeSettings({ ...defaultSettings(companyId, companyName), ...(snap.data() as CompanyPaySettings) }), source: 'cloud', exists: true };
        }
        if (!local) return { settings: defaultSettings(companyId, companyName), source: 'cloud', exists: false };
      } catch (err) {
        if (!isPermissionError(err)) throw err;
        console.warn('payroll_settings 규칙 미배포 — 브라우저 임시 저장을 사용합니다.');
      }
    }
    if (local) return { settings: sanitizeSettings({ ...defaultSettings(companyId, companyName), ...local }), source: 'local', exists: true };
    if (opts.demo && opts.seed) return { settings: sanitizeSettings(opts.seed), source: 'local', exists: true };
    return { settings: defaultSettings(companyId, companyName), source: opts.demo ? 'local' : 'cloud', exists: false };
  },

  async save(settings: CompanyPaySettings, opts: { demo?: boolean } = {}): Promise<SettingsSource> {
    const clean: CompanyPaySettings = {
      ...sanitizeSettings(settings),
      updatedAt: new Date().toISOString(),
      updatedById: auth.currentUser?.uid || 'local',
    };
    if (opts.demo) {
      writeLocal(clean);
      return 'local';
    }
    try {
      await setDoc(doc(db, 'payroll_settings', clean.companyId), clean);
      return 'cloud';
    } catch (err) {
      if (!isPermissionError(err)) throw err;
      writeLocal(clean);
      return 'local';
    }
  },
};
