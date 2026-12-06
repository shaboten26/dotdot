import { locales, selectLocale } from './locales.mjs'

const appLanguageKey = 'dotdot-app-language'
const storageKey = 'dotdot-about-language'
const picker = document.querySelector('#about-language')

function storedLanguage(key) {
  try { return localStorage.getItem(key) } catch { return null }
}

function renderLanguage(language) {
  const copy = locales[language]
  document.documentElement.lang = language
  for (const element of document.querySelectorAll('[data-copy]')) {
    element.textContent = copy[element.dataset.copy]
  }
  for (const element of document.querySelectorAll('[data-label]')) {
    element.setAttribute('aria-label', copy[element.dataset.label])
  }
  for (const element of document.querySelectorAll('[data-alt]')) {
    element.alt = copy[element.dataset.alt]
  }
  document.title = `${copy.title} | dotdot`
  document.querySelector('meta[name="description"]').content = copy.intro
  document.querySelector('meta[property="og:title"]').content = document.title
  document.querySelector('meta[property="og:description"]').content = copy.intro
  picker.value = language
}

function renderFromPreferences() {
  const explicit = new URL(location.href).searchParams.get('lang')
  const appLanguage = storedLanguage(appLanguageKey)
  renderLanguage(selectLocale([appLanguage, explicit, storedLanguage(storageKey), ...(navigator.languages ?? []), navigator.language]))
  picker.closest('label').hidden = Object.hasOwn(locales, appLanguage ?? '')
}

picker.addEventListener('change', () => {
  const language = selectLocale([picker.value])
  try { localStorage.setItem(storageKey, language) } catch { /* URL still keeps the choice. */ }
  const url = new URL(location.href)
  url.searchParams.set('lang', language)
  history.replaceState(null, '', url)
  renderLanguage(language)
})
window.addEventListener('popstate', renderFromPreferences)
window.addEventListener('storage', (event) => {
  if (event.key === appLanguageKey || event.key === null) renderFromPreferences()
})
renderFromPreferences()
