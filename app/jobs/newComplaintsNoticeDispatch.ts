import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { dispatch } from '#services/queue'

/**
 * Dipisah dari NotifyNewComplaintsJob.ts, sama seperti crawlDomainDispatch.ts.
 */
export const NOTIFY_NEW_COMPLAINTS_JOB = 'notify-new-complaints'

export type NewComplaintsPayload = { domainIds: number[] }

export function dispatchNewComplaintsNotice(
    domainIds: number[],
    client?: QueryClientContract
): Promise<boolean> {
    const payload: NewComplaintsPayload = { domainIds }

    return dispatch(NOTIFY_NEW_COMPLAINTS_JOB, payload, { client })
}
