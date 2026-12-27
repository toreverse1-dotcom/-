// Shared only by extension views. Apply before first paint, independently of course playback.
(() => {
  const key='uiMotion',themes=['glass','celadon','night'];
  const sync=()=>{
    let still,theme;
    try {still=localStorage.getItem(key)==='off';theme=localStorage.getItem('uiTheme');}
    catch {still=true;}
    document.documentElement.toggleAttribute('data-still',still);
    const current=themes.includes(theme)?theme:'glass';
    document.documentElement.dataset.theme=current;
    for (const radio of document.querySelectorAll('input[name=uiTheme]')) radio.checked=radio.value===current;
    const toggle=document.getElementById(key);
    if (toggle) toggle.checked=!still;
  };
  sync();
  document.addEventListener('DOMContentLoaded',sync,{once:true});
  window.addEventListener('storage',e=>{if (e.key===key || e.key==='uiTheme' || e.key===null) sync();});
})();
