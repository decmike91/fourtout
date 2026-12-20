// Liaison CNC Studio : SVG des contours, profil de tour, requêtes HTTP (serveur factice).
import http from 'node:http';
import { polylinesToSVG, latheProfile, baseUrl, cncInfo, cncSend } from '../src/cnclink.js';

let n = 0;
const ok = (c, m) => { if (!c) { console.error('ÉCHEC : ' + m); process.exit(1); } n++; };

ok(baseUrl('192.168.1.20') === 'http://192.168.1.20:8686' && baseUrl('pc:9000/') === 'http://pc:9000' && baseUrl('') === 'http://127.0.0.1:8686', 'adresse');

const svg = polylinesToSVG([{ pts: [[10, 10], [50, 10], [50, 30], [10, 30]], closed: true, color: '#ff0000' }]);
ok(/width="40mm" height="20mm" viewBox="0 0 40 20"/.test(svg), 'SVG en mm');
ok(svg.includes('M0 20 L40 20 L40 0 L0 0 Z') && svg.includes('stroke="#ff0000"'), 'Y retourné, contour fermé, couleur');
let err = ''; try { polylinesToSVG([]); } catch (e) { err = e.message; } ok(err, 'rien à envoyer');

// demi-coupe d'axe dans une esquisse, axe V (x = rayon, y = long de l'axe) : épaulement Ø16 sur 30, Ø6 sur 10
const demi = [[0, 0], [8, 0], [8, 30], [3, 30], [3, 40], [0, 40]];
const pr = latheProfile([demi], 'V', 'max');
ok(pr[0][0] === 0 && pr[0][1] === 3 && pr[pr.length - 1][0] === -40 && pr[pr.length - 1][1] === 8, 'profil V : face avant en haut, Z négatif vers le mandrin ' + JSON.stringify(pr));
ok(pr.every((p, i) => !i || p[0] <= pr[i - 1][0]), 'Z décroissant');
const pr2 = latheProfile([demi.map(([x, y]) => [y, -x])], 'H', 'min');
ok(pr2[0][0] === 0 && pr2[0][1] === 8 && pr2[pr2.length - 1][0] === -40 && pr2[pr2.length - 1][1] === 3, 'profil H, face avant à gauche ' + JSON.stringify(pr2));

// serveur factice au format de CNC Studio
const recus = [];
const srv = http.createServer((req, res) => {
  let b = ''; req.on('data', (d) => (b += d));
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.headers['x-cnc-pin'] !== '1234') { res.statusCode = 401; return res.end(JSON.stringify({ erreur: 'code PIN requis' })); }
    if (req.url === '/api/info') return res.end(JSON.stringify({ app: 'CNC Studio', version: '2.1.0', nom: 'atelier', reception: true }));
    recus.push(JSON.parse(b)); res.end(JSON.stringify({ ok: true, poste: 'laser', message: 'reçu' }));
  });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const adr = '127.0.0.1:' + srv.address().port;
const info = await cncInfo({ adr, pin: '1234' });
ok(info.version === '2.1.0', 'info');
err = ''; try { await cncInfo({ adr, pin: '' }); } catch (e) { err = e.message; } ok(err === 'code PIN requis', 'erreur du serveur transmise : ' + err);
const r = await cncSend({ adr, pin: '1234' }, { nom: 'plaque', format: 'svg', contenu: svg, poste: 'laser' });
ok(r.ok && recus[0].format === 'svg' && recus[0].source === 'FreeCAD Lite' && recus[0].contenu === svg, 'envoi');
err = ''; try { await cncInfo({ adr: '127.0.0.1:1', pin: '' }); } catch (e) { err = e.message; } ok(/injoignable/.test(err), 'serveur absent');
srv.close();
// CNC Studio 2.0 : pas de réception → message clair
const v20 = http.createServer((req, res) => { res.setHeader('Content-Type', 'application/json'); if (req.url === '/api/info') return res.end('{"app":"CNC Studio","version":"2.0.0"}'); res.statusCode = 404; res.end('{"erreur":"introuvable"}'); });
await new Promise((r) => v20.listen(0, '127.0.0.1', r));
const a20 = { adr: '127.0.0.1:' + v20.address().port, pin: '' };
err = ''; try { await cncInfo(a20); } catch (e) { err = e.message; } ok(/CNC Studio 2\.1 ou plus récent.*2\.0\.0/.test(err), 'version trop ancienne signalée : ' + err);
err = ''; try { await cncSend(a20, { nom: 'x', format: 'svg', contenu: svg }); } catch (e) { err = e.message; } ok(/2\.1 ou plus récent/.test(err), 'envoi vers CNC Studio 2.0 : message clair');
v20.close();
console.log(`cnclink : ${n} contrôles OK`);
