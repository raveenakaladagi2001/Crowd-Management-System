import { translate } from '../i18n'

export default function PageLoading({ language }) {
  return <div className="page-loading"><span className="loading-spinner" /> {translate(language, 'loadingInsights')}</div>
}
