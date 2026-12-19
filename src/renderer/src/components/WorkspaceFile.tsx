import { FileText } from 'lucide-react'
import { basename, getErrorMessage, joinWorkspacePath } from '../api'
import { useToast } from './ui'

export function WorkspaceFile({
  relativePath,
  workspacePath,
  note
}: {
  relativePath: string
  workspacePath: string
  note?: string
}): React.JSX.Element {
  const toast = useToast()
  const absolute = joinWorkspacePath(workspacePath, relativePath)
  return (
    <button
      type="button"
      className="agc-file-chip"
      title={note ? `${relativePath} · ${note}` : relativePath}
      onClick={() => {
        void window.api.app.openPath(absolute).catch((error) => {
          toast.error(getErrorMessage(error))
        })
      }}
    >
      <FileText size={14} />
      <span className="agc-file-chip__name">{basename(relativePath)}</span>
      <span className="agc-file-chip__path">{relativePath}</span>
    </button>
  )
}
