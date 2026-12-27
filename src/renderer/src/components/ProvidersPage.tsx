import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  KeyRound,
  Pencil,
  PlugZap,
  Plus,
  ShieldCheck,
  TestTube2,
  Trash2
} from 'lucide-react'
import type { ProviderFlavor, ProviderPublic } from '../../../shared/types'
import {
  PROVIDER_PRESETS,
  flavorLabel,
  getErrorMessage,
  presetFor
} from '../api'
import { useApiMutation } from '../hooks'
import {
  Button,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Modal,
  Spinner,
  StatusBadge,
  cx,
  useToast
} from './ui'

function ProviderDialog({
  open,
  provider,
  onClose,
  onSaved
}: {
  open: boolean
  provider: ProviderPublic | null
  onClose: () => void
  onSaved: () => void
}): React.JSX.Element {
  const toast = useToast()
  const [name, setName] = useState('')
  const [flavor, setFlavor] = useState<ProviderFlavor>('openai')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [clearKey, setClearKey] = useState(false)
  const [modelText, setModelText] = useState('')
  const [testing, setTesting] = useState(false)
  const [testError, setTestError] = useState('')
  const [testCount, setTestCount] = useState<number | null>(null)
  const [error, setError] = useState('')

  const saveMutation = useApiMutation({
    mutationFn: window.api.providers.save,
    successMessage: '模型服务已保存',
    invalidate: [['providers'], ['agents'], ['groups-list'], ['group']]
  })

  useEffect(() => {
    if (!open) return
    if (provider) {
      setName(provider.name)
      setFlavor(provider.flavor)
      setBaseUrl(provider.baseUrl)
      setModelText(provider.modelIds.join('\n'))
      setApiKey('')
      setClearKey(false)
    } else {
      setName('')
      setFlavor('openai')
      setBaseUrl('')
      setModelText('')
      setApiKey('')
      setClearKey(false)
    }
    setTestError('')
    setTestCount(null)
    setError('')
  }, [open, provider?.id])

  const activePreset = provider ? undefined : presetFor(flavor, baseUrl)

  function applyPreset(key: string): void {
    const preset = PROVIDER_PRESETS.find((entry) => entry.key === key)
    if (!preset) return
    setFlavor(preset.flavor)
    setBaseUrl(preset.baseUrl)
    if (!provider || name === provider.name || !name) setName(preset.key === 'custom' ? '' : preset.label)
    setTestError('')
    setTestCount(null)
    setError('')
  }

  async function testConnection(): Promise<void> {
    if (testing) return
    setTesting(true)
    setTestError('')
    setTestCount(null)
    try {
      const result = await window.api.providers.test({
        id: provider?.id,
        flavor,
        baseUrl,
        apiKey: apiKey.trim() || undefined
      })
      setTestCount(result.models.length)
      if (result.models.length) setModelText(result.models.join('\n'))
      toast.success(
        result.models.length
          ? `连接成功，发现 ${result.models.length} 个模型`
          : '连接成功，但没有发现模型，可以手动填写模型 ID'
      )
    } catch (reason) {
      setTestError(getErrorMessage(reason))
    } finally {
      setTesting(false)
    }
  }

  async function save(): Promise<void> {
    if (!name.trim()) {
      setError('请填写服务名称。')
      return
    }
    if (!baseUrl.trim()) {
      setError('请填写 API 地址，或选择一个预设服务。')
      return
    }
    setError('')
    try {
      await saveMutation.mutateAsync({
        id: provider?.id,
        name: name.trim(),
        flavor,
        baseUrl: baseUrl.trim(),
        apiKey: clearKey ? undefined : apiKey.trim() || undefined,
        clearApiKey: clearKey || undefined,
        modelIds: modelText
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
      })
      onSaved()
    } catch (reason) {
      setError(getErrorMessage(reason))
    }
  }

  const busy = saveMutation.isPending

  return (
    <Modal
      open={open}
      title={provider ? '编辑模型服务' : '添加模型服务'}
      subtitle="模型服务只作为连接配置；每个 AI 成员再选择具体的服务与模型。"
      size="lg"
      onClose={() => {
        if (!busy) onClose()
      }}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            保存服务
          </Button>
        </>
      }
    >
      {error ? <div className="agc-form-error">{error}</div> : null}
      <div className="agc-preset-grid">
        {PROVIDER_PRESETS.map((preset) => (
          <button
            key={preset.key}
            type="button"
            className={cx(
              'agc-preset',
              (activePreset?.key === preset.key ||
                (provider && flavor === preset.flavor && baseUrl.replace(/\/+$/, '') === preset.baseUrl.replace(/\/+$/, ''))) &&
                'is-active'
            )}
            onClick={() => applyPreset(preset.key)}
          >
            <strong>{preset.label}</strong>
            <span>{preset.description}</span>
          </button>
        ))}
      </div>

      <div className="agc-form-grid">
        <label className="agc-field">
          <span className="agc-field__label">显示名称</span>
          <input
            className="agc-input"
            value={name}
            maxLength={80}
            placeholder="例如：DeepSeek 主账号"
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="agc-field">
          <span className="agc-field__label">接口类型</span>
          <select
            className="agc-select"
            value={flavor}
            onChange={(event) => {
              const next = event.target.value as ProviderFlavor
              setFlavor(next)
              if (!baseUrl.trim()) {
                const preset = PROVIDER_PRESETS.find((entry) => entry.flavor === next)
                if (preset) setBaseUrl(preset.baseUrl)
              }
              setTestError('')
              setTestCount(null)
            }}
          >
            <option value="openai">OpenAI 兼容（DeepSeek / OpenAI / OpenRouter / Ollama / 自定义）</option>
            <option value="anthropic">Anthropic Messages</option>
            <option value="google">Google Gemini</option>
          </select>
        </label>
      </div>

      <label className="agc-field">
        <span className="agc-field__label">API 地址</span>
        <input
          className="agc-input"
          value={baseUrl}
          placeholder="https://api.example.com/v1"
          spellCheck={false}
          onChange={(event) => {
            setBaseUrl(event.target.value)
            setTestError('')
            setTestCount(null)
          }}
        />
        <span className="agc-field__hint">远程地址必须使用 HTTPS；本机 Ollama 等服务可以使用 http://127.0.0.1。</span>
      </label>

      <label className="agc-field">
        <span className="agc-field__label">
          API Key
          {provider?.hasKey ? <em>已保存密钥，留空保持不变</em> : null}
        </span>
        <input
          className="agc-input"
          type="password"
          value={apiKey}
          autoComplete="off"
          disabled={clearKey}
          placeholder={provider?.hasKey ? '••••••••••••（留空保持不变）' : 'sk-…（本地服务可留空）'}
          onChange={(event) => setApiKey(event.target.value)}
        />
        <span className="agc-field__hint agc-field__hint--inline">
          <ShieldCheck size={13} /> Key 通过 Windows 安全存储加密，只保存在这台电脑。
        </span>
        {provider?.hasKey ? (
          <label className="agc-inline-check">
            <input type="checkbox" checked={clearKey} onChange={(event) => setClearKey(event.target.checked)} />
            <span>清除已保存的密钥</span>
          </label>
        ) : null}
      </label>

      <label className="agc-field">
        <span className="agc-field__label">
          模型 ID <em>每行一个，用于在添加成员时提示；也可以手动输入</em>
        </span>
        <textarea
          className="agc-textarea agc-textarea--mono"
          rows={5}
          value={modelText}
          spellCheck={false}
          placeholder={'deepseek-chat\ndeepseek-reasoner'}
          onChange={(event) => setModelText(event.target.value)}
        />
      </label>
      <div className="agc-connection-row">
        <Button variant="secondary" disabled={testing} onClick={() => void testConnection()}>
          {testing ? <Spinner size={14} /> : <TestTube2 size={15} />}
          测试连接并获取模型
        </Button>
        {testCount !== null ? (
          <span className="agc-test-ok">
            连接正常{testCount ? `，发现 ${testCount} 个模型，已填入上方` : '，未发现模型'}。
          </span>
        ) : null}
        {testError ? <span className="agc-test-error">{testError}</span> : null}
      </div>
    </Modal>
  )
}

export function ProvidersPage(): React.JSX.Element {
  const toast = useToast()
  const query = useQuery({ queryKey: ['providers'], queryFn: window.api.providers.list })
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<ProviderPublic | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ProviderPublic | null>(null)
  const [testingId, setTestingId] = useState<string | null>(null)

  const removeMutation = useApiMutation({
    mutationFn: window.api.providers.remove,
    successMessage: '模型服务已删除',
    invalidate: [['providers'], ['agents'], ['groups-list'], ['group']]
  })

  const providers = query.data ?? []

  async function testProvider(provider: ProviderPublic): Promise<void> {
    setTestingId(provider.id)
    try {
      const result = await window.api.providers.test({
        id: provider.id,
        flavor: provider.flavor,
        baseUrl: provider.baseUrl
      })
      toast.success(
        result.models.length
          ? `「${provider.name}」连接正常，API 返回 ${result.models.length} 个模型`
          : `「${provider.name}」连接正常，但 API 没有返回模型列表`
      )
    } catch (error) {
      toast.error(getErrorMessage(error))
    } finally {
      setTestingId(null)
    }
  }

  return (
    <div className="agc-page">
      <header className="agc-page-header">
        <div>
          <span className="agc-eyebrow">Model services</span>
          <h1>模型服务</h1>
          <p>接入你的模型账号。每个 AI 成员再从中选择一个具体模型和角色。</p>
        </div>
        <Button
          variant="primary"
          onClick={() => {
            setEditing(null)
            setDialogOpen(true)
          }}
        >
          <Plus size={15} /> 添加服务
        </Button>
      </header>

      <div className="agc-page-note">
        <ShieldCheck size={15} />
        <span>密钥使用系统安全存储加密，不会进入渲染页面，也不会传给执行成员的命令环境。</span>
      </div>

      {query.isLoading ? (
        <div className="agc-page-loading">
          <Spinner size={22} />
        </div>
      ) : query.isError ? (
        <EmptyState
          icon={<PlugZap size={28} />}
          title="读取模型服务失败"
          description={getErrorMessage(query.error)}
          actions={<Button onClick={() => void query.refetch()}>重试</Button>}
        />
      ) : providers.length === 0 ? (
        <EmptyState
          icon={<PlugZap size={30} />}
          title="先把模型接进来"
          description="添加 DeepSeek、OpenAI、Claude、Gemini、OpenRouter 或本机 Ollama。有了模型服务，才能创建 AI 成员。"
          actions={
            <Button
              variant="primary"
              onClick={() => {
                setEditing(null)
                setDialogOpen(true)
              }}
            >
              <Plus size={15} /> 添加第一个服务
            </Button>
          }
        />
      ) : (
        <div className="agc-card-grid agc-card-grid--providers">
          {providers.map((provider) => (
            <article key={provider.id} className="agc-provider-card">
              <div className="agc-provider-card__head">
                <span className="agc-provider-mark">{provider.name.slice(0, 1).toUpperCase()}</span>
                <div>
                  <h3>{provider.name}</h3>
                  <span>{flavorLabel(provider.flavor)}</span>
                </div>
                <span className="agc-provider-card__actions">
                  <IconButton
                    label={`测试 ${provider.name}`}
                    disabled={testingId === provider.id}
                    onClick={() => void testProvider(provider)}
                  >
                    {testingId === provider.id ? <Spinner size={16} /> : <TestTube2 size={16} />}
                  </IconButton>
                  <IconButton
                    label="编辑服务"
                    onClick={() => {
                      setEditing(provider)
                      setDialogOpen(true)
                    }}
                  >
                    <Pencil size={15} />
                  </IconButton>
                  <IconButton label="删除服务" onClick={() => setDeleteTarget(provider)}>
                    <Trash2 size={15} />
                  </IconButton>
                </span>
              </div>
              <div className="agc-provider-card__url">{provider.baseUrl}</div>
              <div className="agc-provider-card__meta">
                <span className={cx('agc-key-status', provider.hasKey && 'is-set')}>
                  <KeyRound size={13} /> {provider.hasKey ? '密钥已保存' : '未设置密钥'}
                </span>
                <StatusBadge tone="neutral">{provider.modelIds.length} 个候选模型</StatusBadge>
              </div>
              <div className="agc-provider-card__models">
                {provider.modelIds.slice(0, 5).map((model) => (
                  <code key={model}>{model}</code>
                ))}
                {provider.modelIds.length > 5 ? <span>+{provider.modelIds.length - 5}</span> : null}
                {provider.modelIds.length === 0 ? <span>尚未获取模型列表，创建成员时可手动填写模型 ID。</span> : null}
              </div>
            </article>
          ))}
        </div>
      )}

      <ProviderDialog
        open={dialogOpen}
        provider={editing}
        onClose={() => setDialogOpen(false)}
        onSaved={() => setDialogOpen(false)}
      />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="删除模型服务？"
        message={
          deleteTarget
            ? `将删除「${deleteTarget.name}」的连接配置。仍在使用它的 AI 成员会阻止删除；请先修改或删除相关成员。`
            : ''
        }
        confirmLabel="删除服务"
        danger
        busy={removeMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return
          void removeMutation
            .mutateAsync(deleteTarget.id)
            .then(() => setDeleteTarget(null))
            .catch(() => undefined)
        }}
      />
    </div>
  )
}
