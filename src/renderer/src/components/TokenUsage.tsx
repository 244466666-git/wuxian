import { Gauge } from 'lucide-react'
import type { ModelUsageInfo, TurnUsageInfo, UsagePhase } from '../../../shared/types'

const PHASE_LABELS: Record<UsagePhase, string> = {
  plan: '主控规划',
  execute: '成员执行',
  review: '主控验收',
  summary: '最终汇总'
}

function formatNumber(value: number): string {
  return Math.round(value).toLocaleString('zh-CN')
}

function percent(value: number): string {
  return `${value.toFixed(1)}%`
}

function ModelUsageRow({ model }: { model: ModelUsageInfo }): React.JSX.Element {
  const context = model.context
  const usedWidth = context ? Math.min(100, Math.max(0, context.usedPercent)) : 0
  return (
    <div className="agc-usage-model">
      <div className="agc-usage-model__line">
        <span className="agc-usage-model__name" title={`${model.providerName} · ${model.model}`}>
          <strong>{model.memberName}</strong>
          <span>{model.model}</span>
        </span>
        <span className="agc-usage-model__tokens">{formatNumber(model.totalTokens)} Token</span>
        {context ? (
          <span
            className={`agc-usage-context${context.usedPercent >= 80 ? ' is-high' : ''}`}
            title={`${formatNumber(context.tokens)} / ${formatNumber(context.window)} Token；按本轮该成员/模型最近一次请求的输入 + 输出计算。剩余指上下文窗口剩余，不是账户额度。`}
          >
            上下文已用 {percent(context.usedPercent)} · 剩余 {percent(context.remainingPercent)}
          </span>
        ) : (
          <span
            className="agc-usage-context agc-usage-context--unknown"
            title="可在“成员 → 编辑成员 → 上下文窗口”填写该模型的上下文上限。"
          >
            上下文窗口未知
          </span>
        )}
      </div>
      {context ? (
        <div
          className={`agc-usage-meter${context.usedPercent >= 80 ? ' is-high' : ''}`}
          role="progressbar"
          aria-label={`${model.memberName} ${model.model} 上下文占用`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.min(100, Math.round(context.usedPercent))}
        >
          <i style={{ width: `${usedWidth}%` }} />
        </div>
      ) : null}
    </div>
  )
}

export function TokenUsageFooter({ usage }: { usage: TurnUsageInfo }): React.JSX.Element {
  if (usage.unavailable) {
    return (
      <footer className="agc-usage-footer" aria-label="本轮 Token 用量" data-turn-usage="unavailable">
        <div className="agc-usage-summary">
          <Gauge size={13} aria-hidden="true" />
          <span>模型服务未返回 Token 用量</span>
        </div>
      </footer>
    )
  }

  return (
    <footer className="agc-usage-footer" aria-label="本轮 Token 用量" data-turn-usage="available">
      <div className="agc-usage-summary">
        <Gauge size={13} aria-hidden="true" />
        <span className="agc-usage-summary__label">本轮 Token</span>
        <strong>{formatNumber(usage.totalTokens)}</strong>
        <span className="agc-usage-summary__split">
          输入 {formatNumber(usage.inputTokens)} · 输出 {formatNumber(usage.outputTokens)}
        </span>
        {usage.partial ? <span className="agc-usage-warning">部分用量不可用</span> : null}
      </div>
      <div className="agc-usage-models">
        {usage.models.map((model) => (
          <ModelUsageRow key={`${model.memberId}-${model.model}`} model={model} />
        ))}
      </div>
      <details className="agc-usage-details">
        <summary>用量明细</summary>
        <div className="agc-usage-details__body">
          <div className="agc-usage-detail-group">
            <span className="agc-usage-detail-group__title">按模型</span>
            {usage.models.map((model) => (
              <div key={`${model.memberId}-${model.model}`} className="agc-usage-detail-row">
                <span>
                  {model.memberName} · {model.model}
                </span>
                <span>
                  输入 {formatNumber(model.inputTokens)} · 输出 {formatNumber(model.outputTokens)} · {model.calls} 次请求
                </span>
              </div>
            ))}
          </div>
          <div className="agc-usage-detail-group">
            <span className="agc-usage-detail-group__title">按阶段</span>
            {usage.phases.map((phase) => (
              <div key={phase.phase} className="agc-usage-detail-row">
                <span>{PHASE_LABELS[phase.phase] ?? phase.phase}</span>
                <span>
                  输入 {formatNumber(phase.inputTokens)} · 输出 {formatNumber(phase.outputTokens)} · {phase.calls} 次请求
                </span>
              </div>
            ))}
          </div>
        </div>
      </details>
    </footer>
  )
}
