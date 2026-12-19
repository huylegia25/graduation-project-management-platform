import { getPage, mutate } from '../admin/adminApi'

export interface Notification {
  id: string
  subject: string
  message: string
  createdAt: string
  readAt: string | null
}

export const notificationsApi = {
  list: (page: number) => getPage<Notification>('/notifications', { page }),
  markRead: (id: string) => mutate('POST', `/notifications/${id}/read`),
}
