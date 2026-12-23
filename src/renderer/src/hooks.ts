import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { getErrorMessage } from './api'
import { useToast } from './components/ui'

export function useApiMutation<TArgs, TResult>(options: {
  mutationFn: (args: TArgs) => Promise<TResult>
  successMessage?: string | ((result: TResult, args: TArgs) => string)
  invalidate?: readonly QueryKey[]
  onSuccess?: (result: TResult, args: TArgs) => void
}) {
  const queryClient = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: options.mutationFn,
    onSuccess: (result, args) => {
      if (options.invalidate) {
        for (const key of options.invalidate) {
          void queryClient.invalidateQueries({ queryKey: key })
        }
      }
      if (options.successMessage) {
        const message =
          typeof options.successMessage === 'function'
            ? options.successMessage(result, args)
            : options.successMessage
        if (message) toast.success(message)
      }
      options.onSuccess?.(result, args)
    },
    onError: (error) => {
      toast.error(getErrorMessage(error))
    }
  })
}

export function invalidateGroupKeys(
  queryClient: ReturnType<typeof useQueryClient>,
  groupId?: string
): void {
  void queryClient.invalidateQueries({ queryKey: ['groups-list'] })
  void queryClient.invalidateQueries({ queryKey: ['tasks'] })
  if (groupId) void queryClient.invalidateQueries({ queryKey: ['group', groupId] })
  void queryClient.invalidateQueries({ queryKey: ['agents'] })
  void queryClient.invalidateQueries({ queryKey: ['providers'] })
}
