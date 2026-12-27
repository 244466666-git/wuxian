import { useQuery } from '@tanstack/react-query'
import { Database, FolderOpen, Monitor, Moon, ShieldCheck, Sun } from 'lucide-react'
import { getErrorMessage, themeLabel, type ThemePreference } from '../api'
import { Button, Spinner, cx, useToast } from './ui'

export function SettingsPage({
  theme,
  onThemeChange
}: {
  theme: ThemePreference
  onThemeChange: (theme: ThemePreference) => void
}): React.JSX.Element {
  const toast = useToast()
  const infoQuery = useQuery({ queryKey: ['app-info'], queryFn: window.api.app.info })
  const info = infoQuery.data

  async function openPath(path: string): Promise<void> {
    try {
      await window.api.app.openPath(path)
    } catch (error) {
      toast.error(getErrorMessage(error))
    }
  }

  const themes: Array<{ value: ThemePreference; label: string; icon: React.JSX.Element }> = [
    { value: 'dark', label: '深色', icon: <Moon size={17} /> },
    { value: 'light', label: '浅色', icon: <Sun size={17} /> },
    { value: 'system', label: '跟随系统', icon: <Monitor size={17} /> }
  ]

  return (
    <div className="agc-page agc-settings">
      <header className="agc-page-header">
        <div>
          <span className="agc-eyebrow">Preferences</span>
          <h1>设置</h1>
          <p>外观、本地数据，以及应用如何保护你的工作区和密钥。</p>
        </div>
      </header>

      <section className="agc-settings-card">
        <div className="agc-settings-card__head">
          <h2>外观</h2>
          <p>界面跟随 DSH 的信息密度与 QQ 的群聊习惯设计。</p>
        </div>
        <div className="agc-theme-grid">
          {themes.map((item) => (
            <button
              key={item.value}
              type="button"
              className={cx('agc-theme-card', theme === item.value && 'is-active')}
              onClick={() => onThemeChange(item.value)}
              aria-pressed={theme === item.value}
            >
              <span className="agc-theme-card__preview" data-preview={item.value}>
                <i />
                <i />
                <i />
              </span>
              <span className="agc-theme-card__label">
                {item.icon}
                {item.label}
              </span>
            </button>
          ))}
        </div>
        <p className="agc-settings-hint">当前主题：{themeLabel(theme)}。</p>
      </section>

      <section className="agc-settings-card">
        <div className="agc-settings-card__head">
          <h2>本地数据</h2>
          <p>没有云端账号，不需要把对话同步到第三方。数据都保存在本机。</p>
        </div>
        {infoQuery.isLoading || !info ? (
          <div className="agc-page-loading">
            <Spinner size={20} />
          </div>
        ) : (
          <div className="agc-info-list">
            <div className="agc-info-row">
              <span className="agc-info-row__label">版本</span>
              <code>无限 {info.version} · {info.platform}</code>
            </div>
            <div className="agc-info-row">
              <span className="agc-info-row__label">数据目录</span>
              <code className="agc-info-row__path">{info.dataPath}</code>
              <Button variant="secondary" size="sm" onClick={() => void openPath(info.dataPath)}>
                <FolderOpen size={14} /> 打开
              </Button>
            </div>
            <div className="agc-info-row">
              <span className="agc-info-row__label">默认工作区根目录</span>
              <code className="agc-info-row__path">{info.defaultWorkspaceRoot}</code>
              <Button variant="secondary" size="sm" onClick={() => void openPath(info.defaultWorkspaceRoot)}>
                <FolderOpen size={14} /> 打开
              </Button>
            </div>
          </div>
        )}
        <div className="agc-settings-callout">
          <Database size={16} />
          <div>
            <strong>每个群绑定一个真实文件夹</strong>
            <span>
              删除群聊不会删除工作区文件。历史任务、报告和执行记录会随群一起从应用中移除；需要保留的工作区请自行备份。
            </span>
          </div>
        </div>
      </section>

      <section className="agc-settings-card">
        <div className="agc-settings-card__head">
          <h2>安全与边界</h2>
          <p>把这些讲清楚，比给出“全自动”的错觉更重要。</p>
        </div>
        <ul className="agc-security-list">
          <li>
            <ShieldCheck size={16} />
            <span>
              <strong>密钥只在主进程</strong>
              API Key 使用 Windows 安全存储加密，不会传入页面，也不会传给成员执行的命令环境。
            </span>
          </li>
          <li>
            <ShieldCheck size={16} />
            <span>
              <strong>文件工具限制在群工作区内</strong>
              路径守卫会拒绝 ..、符号链接/目录联接和工作区外路径。文件改写前保留快照，命令造成的修改不在快照里。
            </span>
          </li>
          <li>
            <ShieldCheck size={16} />
            <span>
              <strong>命令不是硬沙箱</strong>
              运行 PowerShell 可以访问工作区之外。默认要求逐条确认，只有显式选择“全自动”才会跳过；不要在不信任的目录中使用全自动。
            </span>
          </li>
          <li>
            <ShieldCheck size={16} />
            <span>
              <strong>模型会收到必要上下文</strong>
              提示词、任务说明、相关文件内容和报告会发送给你在“模型服务”里配置的服务商；不要把 API Key 写进文件里。
            </span>
          </li>
        </ul>
      </section>
    </div>
  )
}
