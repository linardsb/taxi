import {
  APPROVAL_REASON_LABEL_KEYS,
  canRequestReview,
  type DriverApprovalNotice,
  type DriverApprovalStatus,
  type MessageKey,
} from '@taxi/shared';
import { useState } from 'react';
import { Banner } from '@/components';
import { ApiError } from '@/features/auth';
import { errorMessageKey, useT, type T } from '@/features/i18n';
import { useMe } from '@/features/onboarding';

const STATUS_KEY: Record<
  Exclude<DriverApprovalStatus, 'approved'>,
  MessageKey
> = {
  pending: 'driver.approval.pending',
  suspended: 'driver.approval.suspended',
  rejected: 'driver.approval.rejected',
};

function reasonLine(reason: DriverApprovalNotice['reason'], t: T): string {
  if (!reason) return t('driver.approval.no_reason');
  return t('driver.approval.reason', {
    reason: reason.text ?? t(APPROVAL_REASON_LABEL_KEYS[reason.code]),
  });
}

/**
 * Where an unapproved driver stands (#322, K3): the decision, its reason and
 * [Request a review], which stays on this screen and turns into "review
 * requested". Nothing for an approved driver.
 *
 * A failure is a second banner, so the decision never leaves the screen. While
 * the last read or request has failed the notice offers no request of its own:
 * [Try again] is the one way on, and nothing is kept to send later.
 */
export function ApprovalNotice() {
  const t = useT();
  const { me, status, errorCode, refetch, requestReview } = useMe();
  const [busy, setBusy] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  // A fresh read settles an earlier failed request: it may show the request
  // recorded after all, or a new decision the old error is not about.
  const [errorFor, setErrorFor] = useState(me);
  if (errorFor !== me) {
    setErrorFor(me);
    setRequestError(null);
  }
  if (!me || me.profile.approvalStatus === 'approved') return null;

  const { approvalStatus } = me.profile;
  const reviewable = canRequestReview(approvalStatus);
  const reviewRequested = me.approval?.reviewRequested ?? false;
  const canAsk = reviewable && !reviewRequested;
  const readFailed = status === 'error';
  // `canAsk` too: the read that shows the request can land before its timeout.
  const askFailed = canAsk && requestError !== null;

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      setRequestError(null);
    } catch (e) {
      setRequestError(e instanceof ApiError ? e.code : 'generic');
    } finally {
      setBusy(false);
    }
  };

  const lines = [t(STATUS_KEY[approvalStatus])];
  if (reviewable) lines.push(reasonLine(me.approval?.reason ?? null, t));
  if (reviewRequested) lines.push(t('driver.approval.review_requested'));

  return (
    <>
      <Banner
        testID="approval-notice"
        tone={approvalStatus === 'pending' ? 'info' : 'warning'}
        text={lines.join('\n')}
        action={
          canAsk && !readFailed && !askFailed
            ? {
                label: t('driver.approval.request_review'),
                onPress: () => void run(requestReview),
                loading: busy,
              }
            : undefined
        }
      />
      {readFailed || askFailed ? (
        <Banner
          testID="approval-error"
          tone="danger"
          text={t(
            errorMessageKey(
              (readFailed ? errorCode : requestError) ?? 'generic',
            ),
          )}
          action={{
            label: t('driver.action.retry'),
            onPress: () => void run(readFailed ? refetch : requestReview),
            loading: busy,
          }}
        />
      ) : null}
    </>
  );
}
