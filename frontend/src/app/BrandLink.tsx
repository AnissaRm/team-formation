import { Anchor, Title } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

/** App name; links to "/" which sends the person to their home page. */
export function BrandLink() {
  const { t } = useTranslation();
  return (
    <Title order={4}>
      <Anchor component={Link} to="/" c="inherit" underline="never">
        {t('common.app.title')}
      </Anchor>
    </Title>
  );
}
