// Rete di sicurezza per gli aggiornamenti: se dopo 12 secondi la pagina è ancora ferma sul
// caricamento (di solito perché il browser mescola file vecchi e nuovi dalla cache),
// riscarica i file del sito e ricarica una sola volta.
(function () {
  var FILE = ['index.html', 'css/app.css', 'js/main.js', 'js/config.js', 'js/data.js', 'js/geo.js', 'js/graph.js',
    'js/model.js', 'js/osm.js', 'js/scene.js', 'js/store.js', 'js/qr.js', 'sw.js'];
  setTimeout(function () {
    var load = document.getElementById('load');
    if (!load || load.classList.contains('out') || sessionStorage.getItem('campus3d.riavvio')) return;
    sessionStorage.setItem('campus3d.riavvio', '1');
    var msg = document.getElementById('loadmsg');
    if (msg) msg.textContent = 'Aggiorno il sito all\'ultima versione…';
    Promise.all(FILE.map(function (f) { return fetch(f, { cache: 'reload' }).catch(function () {}); }))
      .then(function () { location.reload(); });
  }, 12000);
  window.addEventListener('load', function () {
    setTimeout(function () { sessionStorage.removeItem('campus3d.riavvio'); }, 20000);
  });
})();
