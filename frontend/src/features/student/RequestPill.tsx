import { useTranslation } from 'react-i18next';
import type { Schemas } from '../../api';
import { StatusBadge, type StatusKind } from '../../components';

const STATUS_KIND: Record<Schemas['RequestStatus'], StatusKind> = {
  pending: 'neutral', // with a clock icon (Fig 4.2 review, DRAFT_7)
  accepted: 'positive',
  declined: 'negative',
  cancelled: 'neutral',
  expired: 'neutral',
  withdrawn: 'neutral',
};

/** A teammate request's status as a pill (fixed labels: Pending, Accepted, Declined, …). */
export function RequestPill({ status }: { status: Schemas['RequestStatus'] }) {
  const { t } = useTranslation();
  return (
    <StatusBadge
      kind={STATUS_KIND[status]}
      icon={status === 'pending' ? 'clock' : undefined}
      label={t(`student.teammates.status.${status}`)}
    />
  );
}
