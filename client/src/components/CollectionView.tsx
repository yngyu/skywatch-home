import { useEffect, useState } from 'react';
import {
  Award,
  ChevronLeft,
  ChevronRight,
  Compass,
  Database,
  ExternalLink,
  Plane,
  RefreshCw,
  Route,
  Sparkles,
  Trophy,
} from 'lucide-react';
import type { CollectionStats, SightingsPageResponse } from '../../../shared/types';
import { formatRelativeTime, sightingFlightAwareUrl, sightingFr24Url } from '../utils/format';
import { SightingTrackModal } from './SightingTrackModal';

const PAGE_SIZE = 20;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function buildPageNumbers(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) pages.push('ellipsis');
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < total - 1) pages.push('ellipsis');
  pages.push(total);
  return pages;
}

type FetchResult<T> = { ok: true; data: T } | { ok: false; error: string };

async function fetchCollectionStats(): Promise<FetchResult<CollectionStats>> {
  try {
    const res = await fetch('/api/stats/collection');
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = (await res.json()) as CollectionStats;
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

async function fetchSightingsPage(
  targetPage: number,
  rareOnly: boolean
): Promise<FetchResult<SightingsPageResponse>> {
  try {
    const params = new URLSearchParams({
      page: String(targetPage),
      limit: String(PAGE_SIZE),
      onlyRare: rareOnly ? 'true' : 'false',
    });
    const res = await fetch(`/api/sightings?${params.toString()}`);
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = (await res.json()) as SightingsPageResponse;
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

export function CollectionView() {
  const [stats, setStats] = useState<CollectionStats | null>(null);
  const [sightingsPage, setSightingsPage] = useState<SightingsPageResponse | null>(null);
  const [loadingStats, setLoadingStats] = useState(true);
  const [loadingSightings, setLoadingSightings] = useState(true);
  const [page, setPage] = useState(1);
  const [onlyRare, setOnlyRare] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [selectedSightingId, setSelectedSightingId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    void refreshKey;
    let cancelled = false;
    setLoadingStats(true);
    void fetchCollectionStats().then((res) => {
      if (cancelled) return;
      setLoadingStats(false);
      if (res.ok) {
        setStats(res.data);
        setErrorMsg(null);
      } else {
        setErrorMsg(`統計データの読み込みに失敗しました: ${res.error}`);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  useEffect(() => {
    void refreshKey;
    let cancelled = false;
    setLoadingSightings(true);
    void fetchSightingsPage(page, onlyRare).then((res) => {
      if (cancelled) return;
      setLoadingSightings(false);
      if (res.ok) {
        setSightingsPage(res.data);
        if (res.data.page !== page) {
          setPage(res.data.page);
        }
        setErrorMsg(null);
      } else {
        setErrorMsg(`通過ログの読み込みに失敗しました: ${res.error}`);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [page, onlyRare, refreshKey]);

  const handleRefresh = () => {
    setRefreshKey((k) => k + 1);
  };

  const handleToggleRare = () => {
    setOnlyRare((prev) => !prev);
    setPage(1);
  };

  if (loadingStats && !stats) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-slate-400">
        観測図鑑を読み込み中...
      </div>
    );
  }

  if (!stats) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-amber-300">
        <p>{errorMsg ?? 'データを読み込めませんでした'}</p>
        <button
          type="button"
          onClick={handleRefresh}
          className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
        >
          再試行
        </button>
      </div>
    );
  }

  const maxHour = Math.max(1, ...stats.hourlyActivity.map((h) => h.count));
  const maxType = Math.max(1, ...stats.topTypes.map((t) => t.count));
  const maxAirline = Math.max(1, ...stats.topAirlines.map((a) => a.count));

  const sightings = sightingsPage?.items ?? [];
  const totalSightings = sightingsPage?.total ?? 0;
  const totalPages = sightingsPage?.totalPages ?? 1;
  const currentPage = sightingsPage?.page ?? page;
  const rangeStart = totalSightings === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(totalSightings, currentPage * PAGE_SIZE);

  return (
    <div
      className="h-full overflow-y-auto overscroll-contain p-4 sm:p-6"
      style={{ willChange: 'scroll-position' }}
    >
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-bold text-white sm:text-xl">自宅上空コレクション・航空機図鑑</h1>
          <div className="flex items-center gap-2">
            <div
              title="SQLite DB ファイルサイズ（WAL含む）と永続化済み航跡ポイント数"
              className="flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/80 px-3 py-1.5 font-mono-num text-xs text-slate-300"
            >
              <Database className="h-3.5 w-3.5 text-cyan-400" />
              <span>{formatBytes(stats.dbSizeBytes)}</span>
              <span className="text-slate-600">·</span>
              <span className="text-slate-400">{stats.trackPointCount.toLocaleString()} pts</span>
            </div>
            <button
              type="button"
              onClick={handleRefresh}
              className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-sky-500/50 hover:text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingStats || loadingSightings ? 'animate-spin' : ''}`} />
              更新
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
            {errorMsg}
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="text-xs text-slate-400">今日の観測機数</div>
            <div className="mt-1 font-mono-num text-2xl font-bold text-sky-300">
              {stats.todayUniqueAircraft.toLocaleString()}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">ユニーク ICAO</div>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="text-xs text-slate-400">累計ユニーク機数</div>
            <div className="mt-1 font-mono-num text-2xl font-bold text-white">
              {stats.totalUniqueAircraft.toLocaleString()}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">延べ {stats.totalSightings} 通過</div>
          </div>

          <div className="rounded-2xl border border-amber-500/30 bg-amber-950/15 p-4">
            <div className="flex items-center gap-1 text-xs text-amber-300">
              <Sparkles className="h-3.5 w-3.5" />
              レア機コレクション
            </div>
            <div className="mt-1 font-mono-num text-2xl font-bold text-amber-300">
              {stats.rareSightingsCount.toLocaleString()}
            </div>
            <div className="mt-1 text-[11px] text-amber-200/60">A380 / B747 / 特別機等</div>
          </div>

          <div className="rounded-2xl border border-cyan-500/30 bg-cyan-950/15 p-4">
            <div className="flex items-center gap-1 text-xs text-cyan-300">
              <Trophy className="h-3.5 w-3.5" />
              最長受信距離記録
            </div>
            <div className="mt-1 font-mono-num text-2xl font-bold text-cyan-300">
              {stats.maxRangeRecord ? `${stats.maxRangeRecord.distanceKm} km` : '---'}
            </div>
            <div className="mt-1 truncate font-mono-num text-[11px] text-slate-400">
              {stats.maxRangeRecord
                ? `${stats.maxRangeRecord.callsign || stats.maxRangeRecord.hex.toUpperCase()} (${stats.maxRangeRecord.typeCode ?? '?'})`
                : '記録収集中'}
            </div>
          </div>

          <div className="col-span-2 rounded-2xl border border-emerald-500/30 bg-emerald-950/15 p-4 lg:col-span-1">
            <div className="flex items-center gap-1 text-xs text-emerald-300">
              <Compass className="h-3.5 w-3.5" />
              最接近レコード
            </div>
            <div className="mt-1 font-mono-num text-2xl font-bold text-emerald-300">
              {stats.closestRecord ? `${stats.closestRecord.distanceKm} km` : '---'}
            </div>
            <div className="mt-1 truncate font-mono-num text-[11px] text-slate-400">
              {stats.closestRecord
                ? `${stats.closestRecord.callsign || stats.closestRecord.hex.toUpperCase()}`
                : '記録収集中'}
            </div>
          </div>
        </div>

        {/* 24h Activity Chart */}
        <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">過去 24 時間の通過機数推移</h2>
            <span className="font-mono-num text-xs text-slate-400">1時間あたり</span>
          </div>
          <div className="flex h-32 items-stretch gap-1">
            {stats.hourlyActivity.map((item) => {
              const pct = Math.max(4, Math.round((item.count / maxHour) * 100));
              return (
                <div key={item.hour} className="group flex h-full flex-1 flex-col items-center gap-1">
                  <div className="relative flex w-full flex-1 items-end">
                    <div
                      className="w-full rounded-t bg-sky-500/70 transition group-hover:bg-sky-400"
                      style={{ height: item.count === 0 ? '3px' : `${pct}%`, opacity: item.count === 0 ? 0.25 : 1 }}
                      title={`${item.hour}: ${item.count} 機`}
                    />
                  </div>
                  <span className="hidden font-mono-num text-[9px] text-slate-500 sm:block">
                    {item.hour.slice(0, 2)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Top Aircraft Types & Airlines */}
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-4">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
              <Plane className="h-4 w-4 text-sky-400" />
              観測した機種ランキング
            </h2>
            {stats.topTypes.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">まだ機種データが蓄積されていません</p>
            ) : (
              <div className="space-y-2">
                {stats.topTypes.map((t) => (
                  <div key={t.typeCode} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="truncate text-slate-200">
                        <strong className="font-mono-num text-sky-300">{t.typeCode}</strong>
                        {t.typeName && <span className="ml-2 text-slate-400">{t.typeName}</span>}
                      </span>
                      <span className="font-mono-num text-slate-300">{t.count}</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-sky-500"
                        style={{ width: `${(t.count / maxType) * 100}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-4">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
              <Award className="h-4 w-4 text-emerald-400" />
              観測した航空会社ランキング
            </h2>
            {stats.topAirlines.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">まだ航空会社データが蓄積されていません</p>
            ) : (
              <div className="space-y-2">
                {stats.topAirlines.map((a) => (
                  <div key={a.airline} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="truncate text-slate-200">{a.airline}</span>
                      <span className="font-mono-num text-slate-300">{a.count}</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-emerald-500"
                        style={{ width: `${(a.count / maxAirline) * 100}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Recent Sightings Table (DB-paginated) */}
        <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">最近の通過ログ</h2>
              <p className="text-[11px] text-slate-400">
                行の「航跡」ボタンから自宅アンテナで観測した実測航跡マップを開けます
              </p>
            </div>
            <button
              type="button"
              onClick={handleToggleRare}
              className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                onlyRare
                  ? 'border-amber-500/50 bg-amber-500/20 text-amber-300'
                  : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              レア機のみ
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                  <th className="py-2 pr-3">時刻</th>
                  <th className="py-2 pr-3">便名 / HEX</th>
                  <th className="py-2 pr-3">機種 / 登録</th>
                  <th className="py-2 pr-3">ルート</th>
                  <th className="py-2 pr-3">航空会社</th>
                  <th className="py-2 pr-3 text-right">最接近</th>
                  <th className="py-2 pr-3 text-right">航跡</th>
                  <th className="py-2 text-right">外部リンク</th>
                </tr>
              </thead>
              <tbody className={`divide-y divide-slate-800/60 ${loadingSightings ? 'opacity-60' : ''}`}>
                {sightings.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      {loadingSightings
                        ? '読み込み中...'
                        : onlyRare
                          ? '該当するレア機の通過履歴はまだありません。'
                          : 'まだ通過履歴がありません。飛行機が受信されると自動的に記録されます。'}
                    </td>
                  </tr>
                ) : (
                  sightings.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-800/40">
                      <td className="py-2 pr-3 whitespace-nowrap font-mono-num text-slate-400">
                        {formatRelativeTime(s.lastSeen)}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        <span className="font-mono-num font-bold text-amber-200">
                          {s.callsign || s.hex.toUpperCase()}
                        </span>
                        {s.isRare && (
                          <span className="ml-1.5 rounded bg-amber-500/20 px-1 py-0.5 text-[10px] text-amber-300">
                            RARE
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap font-mono-num text-slate-300">
                        {s.typeCode ?? '---'}
                        {s.registration && (
                          <a
                            href={`https://flyteam.jp/registration/${encodeURIComponent(s.registration)}`}
                            target="_blank"
                            rel="noreferrer"
                            title="FlyTeam でこの機体記号を見る"
                            className="ml-1.5 text-sky-400 hover:underline"
                          >
                            {s.registration}
                          </a>
                        )}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap font-mono-num text-sky-300">
                        {s.originIata || s.destIata ? `${s.originIata ?? '?'} → ${s.destIata ?? '?'}` : '---'}
                      </td>
                      <td className="py-2 pr-3 max-w-[160px] truncate text-slate-300">{s.airline ?? '---'}</td>
                      <td className="py-2 pr-3 text-right whitespace-nowrap font-mono-num text-emerald-300">
                        {s.minDistanceKm !== null ? `${s.minDistanceKm} km` : '---'}
                      </td>
                      <td className="py-2 pr-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSelectedSightingId(s.id)}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono-num text-[11px] font-medium transition ${
                            s.trackPoints > 0
                              ? 'border-sky-500/40 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
                              : 'border-slate-700/70 bg-slate-900 text-slate-500 hover:text-slate-300'
                          }`}
                        >
                          <Route className="h-3 w-3" />
                          {s.trackPoints > 0 ? `${s.trackPoints}点` : '詳細'}
                        </button>
                      </td>
                      <td className="py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <a
                            href={sightingFlightAwareUrl(s)}
                            target="_blank"
                            rel="noreferrer"
                            title="FlightAware で開く"
                            className="inline-flex items-center gap-0.5 rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300 hover:bg-sky-500/20"
                          >
                            FA
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                          <a
                            href={sightingFr24Url(s)}
                            target="_blank"
                            rel="noreferrer"
                            title="Flightradar24 で開く"
                            className="inline-flex items-center gap-0.5 rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 hover:bg-amber-500/20"
                          >
                            FR24
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          {totalSightings > 0 && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3 text-xs">
              <span className="font-mono-num text-slate-400">
                {rangeStart.toLocaleString()}–{rangeEnd.toLocaleString()} / 全 {totalSightings.toLocaleString()} 件
              </span>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={currentPage <= 1 || loadingSightings}
                  className="inline-flex items-center gap-0.5 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-300 transition hover:border-sky-500/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  前へ
                </button>

                {buildPageNumbers(currentPage, totalPages).map((entry, idx) =>
                  entry === 'ellipsis' ? (
                    <span key={idx <= 1 ? 'ellipsis-start' : 'ellipsis-end'} className="px-1.5 text-slate-500">
                      …
                    </span>
                  ) : (
                    <button
                      type="button"
                      key={entry}
                      onClick={() => setPage(entry)}
                      disabled={loadingSightings}
                      className={`min-w-7 rounded-lg border px-2 py-1 font-mono-num transition ${
                        entry === currentPage
                          ? 'border-sky-500/60 bg-sky-500/20 font-semibold text-sky-300'
                          : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-white'
                      }`}
                    >
                      {entry}
                    </button>
                  )
                )}

                <button
                  type="button"
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={currentPage >= totalPages || loadingSightings}
                  className="inline-flex items-center gap-0.5 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-300 transition hover:border-sky-500/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  次へ
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Persisted Track Replay Modal */}
      {selectedSightingId !== null && (
        <SightingTrackModal
          sightingId={selectedSightingId}
          onClose={() => setSelectedSightingId(null)}
        />
      )}
    </div>
  );
}
