import { useCallback, useEffect, useState } from 'react';
import { api, type CloudShareEdit, type CloudStatus, type MyShareRow } from '../../lib/api';
import { useT } from '../../i18n';
import '../ShareSelection.css';

const COLLAPSED = 3;

const pad = (n: number) => String(n).padStart(2, '0');
const fmtTime = (ms: number | null) => {
  if (ms == null) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** 复制链接：非安全上下文（云端 http）下 Clipboard API 不可用，退回 textarea + execCommand（同 SharesSettings） */
async function copyText(text: string): Promise<boolean> {
  try {
    if (window.isSecureContext && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 权限被拒 / 非安全上下文：走下面的兜底 */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

interface Props {
  cloudStatus: CloudStatus | null;
  /** 未登录时跳去「云端账号」分类登录 */
  onGoCloud: () => void;
  /** 「继续编辑」：App 负责关设置、带出勾选并进入分享选择态 */
  onContinueShare?: (info: CloudShareEdit) => void;
}

/**
 * 本地版 设置 → 我的分享（2026-12-15 D-598）。
 *
 * - 与云端版「我的分享」不同：这里只列历史分享 + 「继续编辑」；
 * - 点「继续编辑」→ 本地服务用已存的云端会话取该分享 manifest，把原始地点 / 照片 id
 *   映射回本地库当前仍存在的记录 → App 进入分享选择态，可补照片后重新分享；
 * - **重新分享会生成新链接，原分享保持不变**（设密码 / 改有效期 / 撤销 / 删除仍去云端版操作）。
 */
export default function LocalSharesSettings({ cloudStatus, onGoCloud, onContinueShare }: Props) {
  const t = useT();
  const configured = Boolean(cloudStatus?.configured);
  const [rows, setRows] = useState<MyShareRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [listExpanded, setListExpanded] = useState(false);
  const [copyHint, setCopyHint] = useState<{ ok: boolean } | null>(null);

  const load = useCallback(async () => {
    if (!configured) return;
    setLoading(true);
    setError('');
    try {
      const r = await api.cloudShares();
      setRows(Array.isArray(r?.items) ? r.items : []);
    } catch (e: any) {
      setRows([]);
      setError(e?.message || String(e));
    } finally {
      setLoading(false);
    }
  }, [configured]);

  useEffect(() => {
    if (!configured) {
      setRows([]);
      setError('');
      setLoading(false);
      return;
    }
    void load();
  }, [configured, load]);

  const copy = async (url: string) => {
    const ok = await copyText(url);
    setCopyHint({ ok });
    window.setTimeout(() => setCopyHint(null), 2000);
  };

  const continueEdit = async (r: MyShareRow) => {
    if (busyId) return;
    setBusyId(r.id);
    setError('');
    try {
      const info = await api.cloudShareEdit(r.id);
      setBusyId(null);
      if (onContinueShare) onContinueShare(info);
      else setError(t('本地分享入口未接入，请刷新页面后重试'));
    } catch (e: any) {
      setBusyId(null);
      setError(e?.message || String(e));
    }
  };

  const activeRows = listExpanded ? rows : rows.slice(0, COLLAPSED);
  const displayName = cloudStatus?.user?.displayName || cloudStatus?.user?.username || '';

  return (
    <>
      <div className="set-section-head" style={{ marginBottom: 2 }}>
        <h3 className="set-section-title">{t('我的分享')}</h3>
        <span className="set-section-tag">
          {configured ? t('已登录 · {name}', { name: displayName }) : t('未登录')}
        </span>
      </div>
      <p className="set-pane-desc">
        {t('这里列出云端账号里的历史分享；点「继续编辑」会把当时选的照片带进本地选择，补充后再分享。重新分享会生成新链接，原分享保持不变。')}
      </p>

      {!configured ? (
        <>
          <p className="set-hint">
            {t('登录云端账号后，可以在这里查看云端的历史分享，并在本地继续编辑。')}
          </p>
          <div className="set-actions-row">
            <button type="button" className="primary" onClick={onGoCloud}>
              {t('去登录云端账号')}
            </button>
          </div>
        </>
      ) : (
        <>
          {error && (
            <>
              <p className="share-error-text">{t('读取云端分享失败：{error}', { error })}</p>
              <div className="set-actions-row">
                <button type="button" className="ghost" onClick={() => void load()}>
                  {t('重试')}
                </button>
                <button type="button" className="ghost" onClick={onGoCloud}>
                  {t('去登录云端账号')}
                </button>
              </div>
            </>
          )}

          {loading && <p className="share-note">{t('正在读取云端分享…')}</p>}

          {!loading && !error && rows.length === 0 && (
            <p className="share-note">{t('云端还没有分享。')}</p>
          )}

          {!loading && rows.length > 0 && (
            <section className="set-section">
              <div className="set-section-head">
                <h4 className="set-section-title" style={{ fontSize: 'var(--fs-h2)' }}>
                  {t('分享链接')}
                </h4>
                <span className="set-section-tag">{t('{n} 份', { n: rows.length })}</span>
              </div>

              {activeRows.map((r) => {
                const busy = busyId === r.id;
                const ok = r.status === 'ok';
                return (
                  <div className="myshare-row" key={r.id}>
                    <div className="myshare-head">
                      {r.hasCover && (
                        <img
                          className="myshare-cover"
                          src={api.cloudShareCoverUrl(r.id, r.createdAt)}
                          alt=""
                          loading="lazy"
                          onError={(e) => {
                            e.currentTarget.style.visibility = 'hidden';
                          }}
                        />
                      )}
                      <div className="myshare-main">
                        <div className="myshare-title-line">
                          <b>{r.title || t('未命名分享')}</b>
                          {r.mode === 'all' && <span className="myshare-mode">{t('全部形态')}</span>}
                          {r.mode === 'cards' && <span className="myshare-mode">{t('仅手牌分享')}</span>}
                          {r.mode === 'static' && <span className="myshare-mode">{t('静态展示')}</span>}
                          {r.hasPassword && <span className="myshare-pw">{t('已设密码')}</span>}
                        </div>
                        <span className="myshare-time">
                          {t('分享于 {time}', { time: fmtTime(r.createdAt) })}
                        </span>
                        <span className="myshare-stat">
                          {t('{n} 张照片', { n: r.mediaCount })} ·{' '}
                          {t('打开 {views} 次 · 独立访客 {visitors} 人', {
                            views: r.viewCount,
                            visitors: r.visitorCount,
                          })}
                        </span>
                      </div>
                      <div className="myshare-actions">
                        <span
                          className={
                            'myshare-status ' +
                            (r.status === 'ok' ? 'ok' : r.status === 'revoked' ? 'revoked' : 'expired')
                          }
                        >
                          {r.status === 'ok' ? t('有效') : r.status === 'revoked' ? t('已撤销') : t('已过期')}
                        </span>
                        {ok && (
                          <>
                            <button type="button" className="ghost" onClick={() => void copy(r.url)}>
                              {t('复制链接')}
                            </button>
                            <a className="ghost link" href={r.url} target="_blank" rel="noreferrer">
                              {t('预览')}
                            </a>
                          </>
                        )}
                        <button
                          type="button"
                          className="ghost myshare-edit-btn"
                          disabled={busy}
                          onClick={() => void continueEdit(r)}
                        >
                          {busy ? t('正在读取…') : t('继续编辑')}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}

              {rows.length > COLLAPSED && (
                <button
                  type="button"
                  className="text-btn sm myshares-more"
                  onClick={() => setListExpanded((v) => !v)}
                >
                  {listExpanded ? t('收起') : t('展开全部 {n} 份', { n: rows.length })}
                </button>
              )}
            </section>
          )}

          <p className="set-hint">
            {t('重新分享会生成新链接，原分享保持不变；设密码、改有效期、撤销或删除请到云端版「我的分享」操作。')}
          </p>
        </>
      )}

      {copyHint && (
        <div className={copyHint.ok ? 'myshare-toast ok' : 'myshare-toast bad'} role="status">
          {copyHint.ok ? t('链接已复制') : t('复制失败，请手动复制')}
        </div>
      )}
    </>
  );
}
