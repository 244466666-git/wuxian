import { useEffect, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ListChecks,
  MessageSquareText,
  Moon,
  PlugZap,
  Settings,
  Sun,
  UsersRound
} from 'lucide-react'
import {
  applyTheme,
  getErrorMessage,
  readStoredTheme,
  resolveTheme,
  type AppView,
  type LiveStream,
  type ThemePreference
} from './api'
import { GroupDialog } from './components/GroupDialog'
import { ChatPage } from './components/ChatPage'
import { MembersPage } from './components/MembersPage'
import { ProvidersPage } from './components/ProvidersPage'
import { SettingsPage } from './components/SettingsPage'
import { TaskDetailDrawer } from './components/TaskDetailDrawer'
import { TasksPage } from './components/TasksPage'
import { BrandMark, Button, Spinner } from './components/ui'

const NAV_ITEMS: Array<{ view: AppView; label: string; icon: ReactNode }> = [
  { view: 'groups', label: '群聊', icon: <MessageSquareText size={20} /> },
  { view: 'tasks', label: '任务', icon: <ListChecks size={20} /> },
  { view: 'agents', label: '成员', icon: <UsersRound size={20} /> },
  { view: 'providers', label: '模型', icon: <PlugZap size={20} /> },
  { view: 'settings', label: '设置', icon: <Settings size={20} /> }
]

function Splash({ theme }: { theme: ThemePreference }): React.JSX.Element {
  return (
    <div className="agc-splash" data-splash-theme={resolveTheme(theme)}>
      <BrandMark size={58} />
      <div className="agc-splash__title">无限</div>
      <div className="agc-splash__sub">正在准备你的群聊和工作区…</div>
      <div className="agc-splash__bar">
        <span />
      </div>
    </div>
  )
}

export function App(): React.JSX.Element {
  const queryClient = useQueryClient()
  const initialTheme = readStoredTheme()
  const [theme, setTheme] = useState<ThemePreference>(initialTheme)
  const [resolvedTheme, setResolvedTheme] = useState<'dark' | 'light'>(() => resolveTheme(initialTheme))
  const [view, setView] = useState<AppView>('groups')
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(() => {
    try {
      return localStorage.getItem('agc-last-group')
    } catch {
      return null
    }
  })
  const [streams, setStreams] = useState<Record<string, LiveStream>>({})
  const [openAssignmentId, setOpenAssignmentId] = useState<string | null>(null)
  const [newGroupOpen, setNewGroupOpen] = useState(false)

  const providersQuery = useQuery({ queryKey: ['providers'], queryFn: window.api.providers.list })
  const agentsQuery = useQuery({ queryKey: ['agents'], queryFn: window.api.agents.list })
  const groupsQuery = useQuery({ queryKey: ['groups-list'], queryFn: window.api.groups.list })
  const infoQuery = useQuery({ queryKey: ['app-info'], queryFn: window.api.app.info })
  const providers = providersQuery.data ?? []
  const agents = agentsQuery.data ?? []
  const groups = groupsQuery.data ?? []
  const initialLoading = providersQuery.isPending || agentsQuery.isPending || groupsQuery.isPending
  const initialError = providersQuery.error ?? agentsQuery.error ?? groupsQuery.error

  useEffect(() => {
    const resolved = applyTheme(theme)
    setResolvedTheme(resolved)
    try {
      localStorage.setItem('agc-theme', theme)
    } catch {
      // ignore
    }
    if (theme !== 'system') return
    const media = window.matchMedia('(prefers-color-scheme: light)')
    const onChange = (): void => {
      setResolvedTheme(applyTheme('system'))
    }
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [theme])

  useEffect(() => {
    const list = groupsQuery.data
    if (!list) return
    setSelectedGroupId((current) => {
      if (current && list.some((group) => group.id === current)) return current
      return list[0]?.id ?? null
    })
  }, [groupsQuery.data])

  useEffect(() => {
    try {
      if (selectedGroupId) localStorage.setItem('agc-last-group', selectedGroupId)
      else localStorage.removeItem('agc-last-group')
    } catch {
      // ignore
    }
  }, [selectedGroupId])

  useEffect(() => {
    const pending = {
      groups: new Set<string>(),
      list: false,
      tasks: false,
      assignments: false,
      timer: null as number | null
    }
    const flush = (): void => {
      pending.timer = null
      for (const groupId of pending.groups) {
        void queryClient.invalidateQueries({ queryKey: ['group', groupId] })
      }
      pending.groups.clear()
      if (pending.list) {
        pending.list = false
        void queryClient.invalidateQueries({ queryKey: ['groups-list'] })
      }
      if (pending.tasks) {
        pending.tasks = false
        void queryClient.invalidateQueries({ queryKey: ['tasks'] })
      }
      if (pending.assignments) {
        pending.assignments = false
        void queryClient.invalidateQueries({ queryKey: ['assignment'] })
      }
    }
    const schedule = (): void => {
      if (pending.timer !== null) return
      pending.timer = window.setTimeout(flush, 90)
    }

    const dispose = window.api.onEngineEvent((event) => {
      if (event.type === 'group-changed') {
        pending.groups.add(event.groupId)
        pending.list = true
        pending.tasks = true
        pending.assignments = true
        schedule()
        return
      }
      if (event.type === 'groups-changed') {
        pending.list = true
        pending.tasks = true
        schedule()
        return
      }
      if (event.type === 'stream') {
        setStreams((previous) => {
          if (event.done) {
            if (!(event.streamId in previous)) return previous
            const next = { ...previous }
            delete next[event.streamId]
            return next
          }
          return { ...previous, [event.streamId]: event }
        })
      }
    })
    return () => {
      dispose()
      if (pending.timer !== null) window.clearTimeout(pending.timer)
    }
  }, [queryClient])

  function selectGroup(groupId: string | null): void {
    setSelectedGroupId(groupId)
    setOpenAssignmentId(null)
  }

  function openGroupFromTasks(groupId: string): void {
    setView('groups')
    setSelectedGroupId(groupId)
    setOpenAssignmentId(null)
  }

  const streamList = Object.values(streams)

  const retryInitialLoad = (): void => {
    void providersQuery.refetch()
    void agentsQuery.refetch()
    void groupsQuery.refetch()
  }

  let content: ReactNode
  if (initialLoading) {
    content = <Splash theme={theme} />
  } else if (initialError) {
    content = (
      <div className="agc-fatal">
        <BrandMark size={54} />
        <span className="agc-eyebrow">Something went wrong</span>
        <h1>没能读取本地数据</h1>
        <p>{getErrorMessage(initialError)}</p>
        <Button variant="primary" onClick={retryInitialLoad}>
          重新加载
        </Button>
      </div>
    )
  } else if (view === 'groups') {
    content = (
      <ChatPage
        groups={groups}
        agents={agents}
        selectedGroupId={selectedGroupId}
        providerCount={providers.length}
        providers={providers}
        streams={streamList}
        onSelectGroup={selectGroup}
        onNewGroup={() => setNewGroupOpen(true)}
        onOpenAssignment={setOpenAssignmentId}
        onNavigate={setView}
      />
    )
  } else {
    const page =
      view === 'tasks' ? (
        <TasksPage onOpenGroup={openGroupFromTasks} onGoGroups={() => setView('groups')} />
      ) : view === 'agents' ? (
        <MembersPage onNavigate={setView} />
      ) : view === 'providers' ? (
        <ProvidersPage />
      ) : view === 'settings' ? (
        <SettingsPage theme={theme} onThemeChange={setTheme} />
      ) : null
    content = <div className="agc-view-scroll">{page}</div>
  }

  return (
    <div className="agc-app">
      <nav className="agc-rail" aria-label="主导航">
        <div className="agc-rail__brand" title="无限">
          <BrandMark size={34} />
        </div>
        <div className="agc-rail__nav">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.view}
              type="button"
              className={`agc-rail__item${view === item.view ? ' is-active' : ''}`}
              aria-current={view === item.view ? 'page' : undefined}
              title={item.label}
              onClick={() => setView(item.view)}
            >
              <span className="agc-rail__icon">{item.icon}</span>
              <span>{item.label}</span>
            </button>
          ))}
        </div>
        <div className="agc-rail__foot">
          <button
            type="button"
            className="agc-rail__theme"
            title={resolvedTheme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
            aria-label={resolvedTheme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
            onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
          >
            {resolvedTheme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <span className="agc-rail__version">
            {infoQuery.data ? infoQuery.data.version.split('.').slice(0, 2).join('.') : ''}
          </span>
        </div>
      </nav>
      <div className="agc-content">{content}</div>
      <GroupDialog
        open={newGroupOpen}
        mode="create"
        agents={agents}
        onClose={() => setNewGroupOpen(false)}
        onSaved={(groupId) => {
          setNewGroupOpen(false)
          setView('groups')
          setSelectedGroupId(groupId)
          setOpenAssignmentId(null)
          void queryClient.invalidateQueries({ queryKey: ['group', groupId] })
          void queryClient.invalidateQueries({ queryKey: ['tasks'] })
        }}
        onGoMembers={() => {
          setNewGroupOpen(false)
          setView('agents')
        }}
      />
      <TaskDetailDrawer assignmentId={openAssignmentId} onClose={() => setOpenAssignmentId(null)} />
    </div>
  )
}
