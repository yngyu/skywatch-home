import { Activity, Clock, Cpu, HardDrive, Radio, Thermometer, X } from 'lucide-react';
import type { FeederHealth } from '../../../shared/types';
import { formatUptime } from '../utils/format';

interface FeederHealthDrawerProps {
  feeder: FeederHealth;
  onClose: () => void;
}

export function FeederHealthDrawer({ feeder, onClose }: FeederHealthDrawerProps) {
  const history = feeder.msgRateHistory;
  const maxRate = Math.max(5, ...history.map((h) => h.rate));
  const w = 260;
  const h = 56;
  const points =
    history.length > 1
      ? history
          .map((pt, i) => {
            const x = (i / (history.length - 1)) * w;
            const y = h - 4 - (pt.rate / maxRate) * (h - 10);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ')
      : '';

  const tempColor =
    feeder.cpuTempC === null
      ? 'text-slate-400'
      : feeder.cpuTempC >= 70
        ? 'text-red-400'
        : feeder.cpuTempC >= 55
          ? 'text-amber-400'
          : 'text-emerald-400';

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-end">
      <button
        type="button"
        aria-label="閉じる"
        onClick={onClose}
        className="fixed inset-0 bg-black/50 backdrop-blur-xs"
      />
      <div
        role="dialog"
        aria-modal="true"
        className="relative z-10 m-3 w-full max-w-sm rounded-2xl border border-slate-700/70 bg-slate-950/95 p-4 shadow-2xl"
      >
        <div className="mb-3 flex items-center justify-between border-b border-slate-800 pb-2.5">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-cyan-400" />
            <div>
              <h3 className="text-sm font-bold text-white">Feeder 健全性モニター</h3>
              <p className="font-mono-num text-[11px] text-slate-400">ADS-B Feeder ({feeder.feederHost})</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Service Connection Pills */}
        <div className="mb-3 grid grid-cols-3 gap-2 text-center text-[11px]">
          {[
            { label: 'readsb SBS', ok: feeder.sbsConnected },
            { label: 'fr24feed', ok: feeder.fr24Reachable },
            { label: 'node_exporter', ok: feeder.nodeExporterReachable },
          ].map((svc) => (
            <div
              key={svc.label}
              className={`rounded-xl border px-2 py-1.5 font-medium ${
                svc.ok
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-slate-700 bg-slate-900 text-slate-400'
              }`}
            >
              <span
                className={`mr-1.5 inline-block h-1.5 w-1.5 rounded-full ${
                  svc.ok ? 'bg-emerald-400' : 'bg-slate-500'
                }`}
              />
              {svc.label}
            </div>
          ))}
        </div>

        {/* Message Rate Sparkline */}
        <div className="mb-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-slate-400">
              <Activity className="h-3.5 w-3.5 text-cyan-400" />
              ADS-B メッセージレート
            </span>
            <span className="font-mono-num font-bold text-cyan-300">{feeder.messagesPerSec} msg/s</span>
          </div>
          <svg viewBox={`0 0 ${w} ${h}`} className="h-14 w-full" role="img" aria-label="ADS-B message rate sparkline">
            {points ? (
              <polyline
                fill="none"
                stroke="#22d3ee"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={points}
              />
            ) : (
              <text x="50%" y="55%" textAnchor="middle" fill="#64748b" fontSize="11">
                計測中...
              </text>
            )}
          </svg>
        </div>

        {/* Feeder Hardware Metrics */}
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-2.5">
            <div className="flex items-center gap-1 text-[11px] text-slate-400">
              <Thermometer className="h-3.5 w-3.5" />
              CPU 温度
            </div>
            <div className={`mt-1 font-mono-num text-lg font-bold ${tempColor}`}>
              {feeder.cpuTempC !== null ? `${feeder.cpuTempC.toFixed(1)} °C` : '---'}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-2.5">
            <div className="flex items-center gap-1 text-[11px] text-slate-400">
              <Cpu className="h-3.5 w-3.5" />
              Load Avg (1m)
            </div>
            <div className="mt-1 font-mono-num text-lg font-bold text-slate-100">
              {feeder.load1 !== null ? feeder.load1.toFixed(2) : '---'}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-2.5">
            <div className="flex items-center gap-1 text-[11px] text-slate-400">
              <HardDrive className="h-3.5 w-3.5" />
              メモリ使用率
            </div>
            <div className="mt-1 font-mono-num text-sm font-bold text-slate-100">
              {feeder.memUsedMb !== null && feeder.memTotalMb !== null
                ? `${feeder.memUsedMb} / ${feeder.memTotalMb} MB (${feeder.memPercent}%)`
                : '---'}
            </div>
            {feeder.memPercent !== null && (
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-sky-400"
                  style={{ width: `${Math.min(100, feeder.memPercent)}%` }}
                />
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-2.5">
            <div className="flex items-center gap-1 text-[11px] text-slate-400">
              <Clock className="h-3.5 w-3.5" />
              稼働時間
            </div>
            <div className="mt-1 font-mono-num text-sm font-bold text-slate-100">
              {formatUptime(feeder.uptimeSec)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
