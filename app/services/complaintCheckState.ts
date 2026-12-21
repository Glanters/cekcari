import AppSetting from '#models/AppSetting'

export const COMPLAINT_CHECK_STATE_KEY = 'complaints.automatic_check'

export type ComplaintCheckCondition =
    'running' | 'refused' | 'rate_limited' | 'unreachable' | 'unrecognized'

// retryAt terisi selama pengecekan ditunda, sehingga worker yang dimulai ulang tetap menunggu.
export type ComplaintCheckState = { condition: ComplaintCheckCondition; retryAt: string | null }

/**
 * Keadaan pengecek aduan otomatis: ditulis worker antrean, dibaca panel. Null bila belum pernah berjalan.
 */
export async function complaintCheckState(): Promise<ComplaintCheckState | null> {
    return (await AppSetting.valueOf(COMPLAINT_CHECK_STATE_KEY, null)) as ComplaintCheckState | null
}

export async function setComplaintCheckState(state: ComplaintCheckState): Promise<void> {
    const current = await complaintCheckState()

    if (current?.condition !== state.condition || current.retryAt !== state.retryAt) {
        await AppSetting.store(COMPLAINT_CHECK_STATE_KEY, state, null)
    }
}
