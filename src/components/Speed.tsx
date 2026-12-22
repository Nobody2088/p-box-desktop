import { Icon } from '../art'
import { useI18n } from '../i18n'
import { formatCompactSpeed } from '../lib/format'

interface SpeedProps {
  up?: boolean
  value: number
  className?: string
  compact?: boolean
}

/** Download / upload readout shared by all three skins. */
export function Speed({ up = false, value, className, compact }: SpeedProps) {
  const { t } = useI18n('overview')
  const formatted = formatCompactSpeed(value)
  return (
    <div className={['speed', up ? 'up' : 'down', compact ? 'compact' : '', className].filter(Boolean).join(' ')}>
      <label>
        <Icon name={up ? 'arrow-up' : 'arrow-down'} size={compact ? 13 : 15} />
        {up ? t('上传') : t('下载')}
      </label>
      <div>
        <b>{formatted.value}</b>
        <small> {formatted.unit}</small>
      </div>
    </div>
  )
}
