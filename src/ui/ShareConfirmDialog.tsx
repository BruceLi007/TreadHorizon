import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type ShareExportStatus } from '../lib/api';
import { useT } from '../i18n';
import CloseIcon from './CloseIcon';
import './ShareSelection.css';

/**
 * 2026-12-15 D-598：从本地「我的分享 → 继续编辑」打开的旧分享预设。
 * 只带出标题 / 展示形式 / 封面（密码取不回；有效期按新分享默认）。
 */
export interface SharePreset {
  title?: string;
  mode?: ShareMode;
  coverId?: string | null;
  /** 旧分享标题（提示「原分享保持不变」用；空串 = 未命名） */
  fromTitle?: string;
}

interface Props {
  open: boolean;
  placeIds: string[];
  mediaIds: string[];
  /** 2026-12-02：上传封面照片要落到的到访（第一张已选照片所在到访；没有照片时取第一个到访） */
  coverVisitId?: string;
  /** 2026-12-15 D-598：历史分享继续编辑时的预设（打开弹窗时读一次） */
  preset?: SharePreset | null;
  counts: { places: number; visits: number; photos: number };
  range: { from: string; to: string } | null;
  displayName?: string;
  /** 云端是否已登录（2026-11-18 D-524：登录后直接上传，不再导出 zip） */
  cloudReady: boolean;
  /** 已登录账号的显示名（按钮上显示） */
  cloudName?: string;
  onClose: () => void;
  /** 未登录时点「登录云端后上传」→ 打开 设置 → 云端账号 */
  onNeedLogin: () => void;
  /** 上传成功（弹窗还开着，结果页要留着给用户看链接） */
  onShared: () => void;
  /** 用户关掉「已上传到云端」结果页：这时才清空分享选择 */
  onDone?: () => void;
}

type Phase = 'confirm' | 'starting' | 'running' | 'done' | 'error';
export type ShareMode = 'site' | 'cards' | 'static';
type Step = 'form' | 'mode';

const MODES: { id: ShareMode; label: string; desc: string; badge: string }[] = [
  {
    id: 'site',
    label: '整体分享',
    desc: '地图 · 时间轴 · My旅迹 · 照片墙，外加手牌；访客可自由浏览整站。',
    badge: '默认',
  },
  {
    id: 'cards',
    label: '仅手牌分享',
    desc: '像年度存档一样逐站翻阅手牌，可滑动 / 放大 / 看全部照片。',
    badge: '可交互',
  },
  {
    id: 'static',
    label: '静态展示',
    desc: '1 张年度存档卡 + 每站一张手牌图（PNG），只读、可保存。',
    badge: '图片',
  },
];

const fmtBytes = (n: number) => {
  const v = Number(n) || 0;
  if (v >= 1024 ** 2) return `${(v / 1024 ** 2).toFixed(1)} MB`;
  if (v >= 1024) return `${(v / 1024).toFixed(0)} KB`;
  return `${v} B`;
};

const EXPIRY: { id: string; label: string }[] = [
  { id: '1h', label: '1 小时' },
  { id: '24h', label: '24 小时' },
  { id: '7d', label: '7 天' },
  { id: 'forever', label: '不限时' },
];

/**
 * 分享确认（2026-11-18 D-524 重做）：
 * - 选择流程不变，确认后**直接上传云端**（不再让用户挑文件夹导出 zip）；
 * - 密码不在本地设，上传后在云端「我的分享」里按条设置；
 * - 封面可选（默认第一张），只传 1280 长边缩略图。
 */
export default function ShareConfirmDialog({
  open,
  placeIds,
  mediaIds,
  coverVisitId,
  preset,
  counts,
  range,
  displayName,
  cloudReady,
  cloudName,
  onClose,
  onNeedLogin,
  onShared,
  onDone,
}: Props) {
  const t = useT();
  const [phase, setPhase] = useState<Phase>('confirm');
  const [step, setStep] = useState<Step>('form');
  const [mode, setMode] = useState<ShareMode>('site');
  const [includeNotes, setIncludeNotes] = useState(true);
  const [includeCompanions, setIncludeCompanions] = useState(true);
  const [expiresIn, setExpiresIn] = useState('24h');
  const [title, setTitle] = useState('');
  const [coverId, setCoverId] = useState<string | null>(null);
  /** 2026-12-02（用户要求）：封面改成上传本地照片；上传成功的照片也要并进本次分享的媒体列表 */
  const [extraCoverIds, setExtraCoverIds] = useState<string[]>([]);
  const [coverBusy, setCoverBusy] = useState(false);
  const [coverErr, setCoverErr] = useState('');
  const coverFileRef = useRef<HTMLInputElement | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [status, setStatus] = useState<ShareExportStatus | null>(null);
  const [error, setError] = useState('');
  /** 2026-11-19 D-543：云端账号用量（分享限额 = 上限 − 已用；打开弹窗时拉一次） */
  const [usage, setUsage] = useState<{
    quotaBytes: number;
    mediaBytes: number;
    sharesBytes: number;
  } | null>(null);
  const sharedRef = useRef(false);
  /**
   * 2026-11-18 D-526：mediaIds 是 App 每次渲染都新建的数组，**不能**当 effect 依赖，
   * 否则上传完成时 onShared 引起的 App 重渲染会把弹窗重置回「确认分享」（结果页与链接全丢）。
   * effect 只跟 open；打开那一刻的媒体列表用 ref 取。
   */
  const mediaIdsRef = useRef(mediaIds);
  mediaIdsRef.current = mediaIds;
  /** 2026-12-15 D-598：预设只在打开那一刻读一次；之后 App 重渲染不影响已填内容 */
  const presetRef = useRef(preset ?? null);
  presetRef.current = preset ?? null;

  const estimate = useMemo(() => mediaIds.length * 99 * 1024, [mediaIds.length]);

  /** 2026-11-19 D-543：本次可用 = 账号上限 − 已用（快照 + 已有分享） */
  const quota = Number(usage?.quotaBytes) || 0;
  const usedBytes = (Number(usage?.mediaBytes) || 0) + (Number(usage?.sharesBytes) || 0);
  const remaining = quota > 0 ? Math.max(0, quota - usedBytes) : 0;
  const overQuota = quota > 0 && estimate > remaining;

  useEffect(() => {
    if (!open) return;
    const p = presetRef.current;
    setPhase('confirm');
    setStep('form');
    setMode(p?.mode || 'site');
    setJobId(null);
    setStatus(null);
    setError('');
    setTitle(p?.title || '');
    setExpiresIn('24h');
    setIncludeNotes(true);
    setIncludeCompanions(true);
    setCoverId(
      p?.coverId && mediaIdsRef.current.includes(p.coverId)
        ? p.coverId
        : mediaIdsRef.current[0] || null
    );
    setExtraCoverIds([]);
    setCoverBusy(false);
    setCoverErr('');
    sharedRef.current = false;
  }, [open]);

  /**
   * 2026-11-19 D-543：打开确认弹窗时拉云端用量，把「本次可用 = 上限 − 已用」直接显示出来；
   * 用户上传过分享后，下一次的可用额度会自然变小。
   */
  useEffect(() => {
    if (!open || !cloudReady) {
      setUsage(null);
      return;
    }
    let alive = true;
    api
      .cloudStatus()
      .then((st) => {
        if (alive) setUsage(st.usage || null);
      })
      .catch(() => {
        /* 拿不到用量：不显示限额，上传时由服务端兜底 */
      });
    return () => {
      alive = false;
    };
  }, [open, cloudReady]);

  useEffect(() => {
    if (!jobId) return;
    let alive = true;
    let timer: number | null = null;
    const tick = async () => {
      try {
        const s = await api.shareExportStatus(jobId);
        if (!alive) return;
        setStatus(s);
        if (s.state === 'running') {
          timer = window.setTimeout(tick, 700);
          return;
        }
        setJobId(null);
        if (s.state === 'done') {
          setPhase('done');
          if (!sharedRef.current) {
            sharedRef.current = true;
            onShared();
          }
        } else {
          setPhase('error');
          setError(s.error || t('上传失败'));
        }
      } catch (e: any) {
        if (!alive) return;
        setJobId(null);
        setPhase('error');
        setError(e?.message || String(e));
      }
    };
    timer = window.setTimeout(tick, 500);
    return () => {
      alive = false;
      if (timer != null) window.clearTimeout(timer);
    };
  }, [jobId, onShared, t]);

  if (!open) return null;

  /**
   * 2026-12-02（用户要求）：封面不再列出全部照片，改成「上传一张本地照片」。
   * - 优先用 File System Access API，`startIn: 'pictures'` → 默认打开系统「图片」文件夹；
   * - 不支持时退回 <input type=file>（浏览器会记住上次打开过的目录）。
   */
  const uploadCoverFile = async (file: File) => {
    if (!coverVisitId) {
      setCoverErr(t('请先选择一个地点，再上传封面照片'));
      return;
    }
    setCoverBusy(true);
    setCoverErr('');
    try {
      const res = await api.uploadOne(coverVisitId, file);
      const id =
        res.added?.[0]?.id ||
        res.skipped?.find((s) => s.reason === 'duplicate' && s.mediaId)?.mediaId ||
        '';
      if (!id) {
        setCoverErr(
          t('上传封面失败：{msg}', {
            msg: res.errors?.[0] || t('没有返回照片'),
          })
        );
        return;
      }
      setCoverId(id);
      setExtraCoverIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    } catch (e: any) {
      setCoverErr(t('上传封面失败：{msg}', { msg: e?.message || String(e) }));
    } finally {
      setCoverBusy(false);
    }
  };

  const pickCover = async () => {
    if (!coverVisitId) {
      setCoverErr(t('请先选择一个地点，再上传封面照片'));
      return;
    }
    setCoverErr('');
    const w = window as any;
    if (typeof w.showOpenFilePicker === 'function') {
      try {
        const [handle] = await w.showOpenFilePicker({
          multiple: false,
          startIn: 'pictures',
          types: [
            {
              description: t('图片'),
              accept: { 'image/*': ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.gif', '.bmp'] },
            },
          ],
        });
        const file: File = await handle.getFile();
        await uploadCoverFile(file);
        return;
      } catch (e: any) {
        if (e?.name === 'AbortError') return; // 用户取消
        /* 其它错误（浏览器不支持 / 权限）→ 退回 input */
      }
    }
    coverFileRef.current?.click();
  };

  const begin = async () => {
    if (!cloudReady) {
      onNeedLogin();
      return;
    }
    setError('');
    setPhase('starting');
    try {
      const j = await api.startShareExport({
        placeIds,
        // 2026-12-02：上传的封面照片也要作为本次分享的媒体一起打包，否则服务端找不到封面
        mediaIds: [...new Set([...mediaIds, ...extraCoverIds])],
        includeNotes,
        includeCompanions,
        title: title.trim(),
        dir: '',
        cloud: true,
        expiresIn,
        coverMediaId: coverId || undefined,
        displayName,
        mode,
      });
      setPhase('running');
      setJobId(j.jobId);
    } catch (e: any) {
      setPhase('error');
      setError(e?.message || String(e));
    }
  };

  const cancel = async () => {
    if (jobId) {
      try {
        await api.cancelShareExport(jobId);
      } catch {
        /* ignore */
      }
    }
    setPhase('confirm');
    setJobId(null);
    setStatus(null);
  };

  const copyLink = async () => {
    const u = status?.cloudUrl || '';
    if (!u) return;
    try {
      await navigator.clipboard.writeText(u);
    } catch {
      /* 非安全上下文时用户可手动复制 */
    }
  };

  /** 关弹窗：如果已经上传成功，顺手清空分享选择（下一次重新勾） */
  const closeSelf = () => {
    if (phase === 'done') onDone?.();
    onClose();
  };

  const progress =
    status?.phase === 'upload' && Number(status.bytes) > 0
      ? Math.round(((Number(status.uploaded) || 0) / Number(status.bytes)) * 100)
      : status?.phase === 'zip' && Number(status.zipTotal) > 0
        ? Math.round(((Number(status.zipDone) || 0) / Number(status.zipTotal)) * 100)
        : status && status.total > 0
          ? Math.round((status.done / status.total) * 100)
          : 4;

  return (
    <div className="share-modal-mask" role="dialog" aria-modal="true" onClick={closeSelf}>
      <div className="share-modal" onClick={(e) => e.stopPropagation()}>
        {phase !== 'done' && (
          <button type="button" className="share-modal-x" onClick={closeSelf} aria-label={t('关闭')}>
            <CloseIcon size={22} />
          </button>
        )}

        {(phase === 'confirm' || phase === 'starting') && step === 'form' && (
          <>
            <h2>{t('确认分享')}</h2>
            <dl className="share-confirm-stats">
              <div>
                <dt>{t('时段')}</dt>
                <dd>{range ? `${range.from} ~ ${range.to}` : t('未选择到访')}</dd>
              </div>
              <div>
                <dt>{t('地点')}</dt>
                <dd>{t('{n} 个', { n: counts.places })}</dd>
              </div>
              <div>
                <dt>{t('到访')}</dt>
                <dd>{t('{n} 次', { n: counts.visits })}</dd>
              </div>
              <div>
                <dt>{t('照片')}</dt>
                <dd>
                  {t('{n} 张', { n: counts.photos })} · {t('约 {size}', { size: fmtBytes(estimate) })}
                </dd>
              </div>
              <div>
                <dt>{t('账号空间')}</dt>
                <dd>
                  {quota > 0
                    ? t('剩余 {free}（上限 {quota}，已用 {used}）', {
                        free: fmtBytes(remaining),
                        quota: fmtBytes(quota),
                        used: fmtBytes(usedBytes),
                      })
                    : t('未获取到')}
                </dd>
              </div>
            </dl>
            {overQuota && (
              <p className="share-error-text">
                {t('本次约 {size}，超过账号剩余空间 {free}；可以减少照片，或先在云端扩容。', {
                  size: fmtBytes(estimate),
                  free: fmtBytes(remaining),
                })}
              </p>
            )}
            {preset && (
              <p className="share-note">
                {t('已从历史分享「{title}」带出勾选和设置；上传会生成新链接，原分享保持不变。', {
                  title: preset.fromTitle || t('未命名分享'),
                })}
              </p>
            )}

            <div className="share-field-row">
              <label className="share-field">
                <span>{t('有效期')}</span>
                <select value={expiresIn} onChange={(e) => setExpiresIn(e.target.value)}>
                  {EXPIRY.map((o) => (
                    <option key={o.id} value={o.id}>
                      {t(o.label)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="share-field">
                <span>{t('标题（可选）')}</span>
                <input
                  value={title}
                  maxLength={200}
                  placeholder={t('例如：2026 秋 · 川西')}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
            </div>

            <div className="share-cover-row">
              <span className="share-cover-label">{t('封面')}</span>
              {coverId ? (
                <img className="share-cover-thumb" src={api.thumbUrl(coverId)} alt="" />
              ) : (
                <span className="share-cover-empty">{t('默认第一张')}</span>
              )}
              <button
                type="button"
                className="ghost"
                onClick={() => void pickCover()}
                disabled={coverBusy}
              >
                {coverBusy ? t('正在上传封面…') : t('上传封面照片…')}
              </button>
              <input
                ref={coverFileRef}
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void uploadCoverFile(file);
                }}
              />
            </div>
            <p className="share-note">
              {t('封面从本地选一张照片，上传后会加到这个地点的照片里；默认打开「图片」文件夹。')}
            </p>
            {coverErr && <p className="share-warn">{coverErr}</p>}

            <div className="share-checks">
              <label>
                <input
                  type="checkbox"
                  checked={includeNotes}
                  onChange={(e) => setIncludeNotes(e.target.checked)}
                />
                {t('包含到访笔记')}
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={includeCompanions}
                  onChange={(e) => setIncludeCompanions(e.target.checked)}
                />
                {t('包含同行人')}
              </label>
            </div>

            <p className="share-note">
              {t('上传的是 1280 长边缩略图，不含原图 / 视频 / 秘密基地；上传后可在云端「我的分享」里设访问密码。')}
            </p>
            {!cloudReady && (
              <p className="share-warn">
                {t('还没有登录云端账号：登录后就能直接上传（设置 → 云端账号）。')}
              </p>
            )}

            <div className="share-modal-actions">
              <button type="button" className="ghost" onClick={onClose} disabled={phase === 'starting'}>
                {t('取消')}
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => setStep('mode')}
                disabled={phase === 'starting'}
              >
                {t('确认分享')}
              </button>
            </div>
          </>
        )}

        {(phase === 'confirm' || phase === 'starting') && step === 'mode' && (
          <>
            <h2>{t('选择展示形式')}</h2>
            <p className="share-note">
              {t('已选 {places} 个地点 · {visits} 次到访 · {photos} 张照片', {
                places: counts.places,
                visits: counts.visits,
                photos: counts.photos,
              })}
            </p>
            <div className="share-modes">
              {MODES.map((m) => (
                <button
                  type="button"
                  key={m.id}
                  className={'share-mode' + (mode === m.id ? ' on' : '')}
                  onClick={() => setMode(m.id)}
                  disabled={phase === 'starting'}
                >
                  <span className="share-mode-ic" aria-hidden="true">
                    {m.id === 'site' ? (
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                        <path d="M4 5.5h16v13H4z" />
                        <path d="M4 9h16M9 9v9.5" />
                        <circle cx="15.5" cy="13.5" r="1.6" />
                      </svg>
                    ) : m.id === 'cards' ? (
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                        <rect x="8" y="3.5" width="10" height="14" rx="1.6" />
                        <rect x="3.5" y="6.5" width="10" height="14" rx="1.6" transform="rotate(-10 8.5 13.5)" />
                        <path d="M12 20.5v1" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                        <rect x="4" y="4" width="16" height="16" rx="2" />
                        <path d="M4 15l4.5-4.5 4 4L16 11l4 4" />
                        <circle cx="9" cy="8.5" r="1.4" />
                      </svg>
                    )}
                  </span>
                  <b>
                    {t(m.label)}
                    <em>{t(m.badge)}</em>
                  </b>
                  <span>{t(m.desc)}</span>
                  <i className="share-mode-dot" />
                </button>
              ))}
            </div>
            <div className="share-modal-actions">
              <button
                type="button"
                className="ghost"
                onClick={() => setStep('form')}
                disabled={phase === 'starting'}
              >
                {t('上一步')}
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => void begin()}
                disabled={phase === 'starting'}
              >
                {phase === 'starting'
                  ? t('正在准备…')
                  : cloudReady
                    ? t('上传到云端{name}', { name: cloudName ? ` · ${cloudName}` : '' })
                    : t('登录云端后上传')}
              </button>
            </div>
            <p className="share-note">
              {t('选好后生成分享链接；静态展示会在访客打开时用同一套年度存档渲染出 1 张年度卡 + 每站手牌图。')}
            </p>
          </>
        )}

        {phase === 'running' && (
          <>
            <h2>
              {status?.phase === 'upload'
                ? t('正在上传到云端…')
                : status?.phase === 'zip'
                  ? t('正在打包成 zip…')
                  : t('正在生成缩略图…')}
            </h2>
            <p className="share-note">
              {status
                ? status.phase === 'upload'
                  ? t('正在上传… {pct}%（{done} / {total}）', {
                      pct: progress,
                      done: fmtBytes(Number(status.uploaded) || 0),
                      total: fmtBytes(Number(status.bytes) || 0),
                    })
                  : status.phase === 'zip'
                    ? t('正在打包成 zip… {pct}%（{done} / {total}）', {
                        pct: progress,
                        done: fmtBytes(Number(status.zipDone) || 0),
                        total: fmtBytes(Number(status.zipTotal) || 0),
                      })
                    : t('已处理 {done} / {total} 张照片', {
                        done: status.done,
                        total: Math.max(1, status.total),
                      })
                : t('正在读取照片…')}
            </p>
            <div className="share-progress">
              <span style={{ width: `${progress}%` }} />
            </div>
            {status && status.skipped > 0 && (
              <p className="share-warn">{t('已跳过 {n} 张无法读取的照片。', { n: status.skipped })}</p>
            )}
            <p className="share-note">{t('上传在后台进行，关掉这个窗口也不会中断。')}</p>
            <div className="share-modal-actions">
              <button type="button" className="ghost" onClick={() => void cancel()}>
                {t('取消上传')}
              </button>
            </div>
          </>
        )}

        {phase === 'done' && (
          <>
            <h2>{t('已上传到云端')}</h2>
            <p className="share-path">{status?.cloudUrl || ''}</p>
            {status && status.bytes > 0 && (
              <p className="share-note">{t('分享包 {size}', { size: fmtBytes(status.bytes) })}</p>
            )}
            <div className="share-modal-actions wrap">
              <button type="button" className="primary" onClick={() => void copyLink()}>
                {t('复制链接')}
              </button>
              {status?.cloudUrl && (
                <a className="share-site-btn" href={status.cloudUrl} target="_blank" rel="noreferrer">
                  {t('打开预览')}
                </a>
              )}
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setPhase('confirm');
                  setStep('form');
                  setMode('site');
                  setStatus(null);
                }}
              >
                {t('再传一份')}
              </button>
            </div>
            <p className="share-note">
              {t('这条分享已经出现在云端「设置 → 我的分享」里，可以在那里预览、设密码、撤销或删除。')}
            </p>
            <div className="share-modal-actions">
              <button type="button" className="primary" onClick={closeSelf}>
                {t('完成')}
              </button>
            </div>
          </>
        )}

        {phase === 'error' && (
          <>
            <h2>{t('上传失败')}</h2>
            <p className="share-error-text">{error}</p>
            <div className="share-modal-actions">
              <button type="button" className="ghost" onClick={onClose}>
                {t('关闭')}
              </button>
              <button type="button" className="primary" onClick={() => void begin()}>
                {t('重试')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
