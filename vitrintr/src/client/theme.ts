// Boyamadan önce çalışır; v3.2 tema tercihini de okur.
(() => {
  let t: string | null = null;
  try { t = (localStorage.getItem('vitrintr:theme') ?? localStorage.getItem('vitrintr_v3_theme') ?? '').replaceAll('"', ''); } catch { /* depolama kapalı */ }
  const dark = t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0d1117' : '#ffffff');
})();
