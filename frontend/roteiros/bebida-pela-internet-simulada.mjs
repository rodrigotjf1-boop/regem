// O SERVIDOR SIMULADO e o palco do roteiro de "Bebida alcoólica pela internet" (`bebida-pela-internet.mjs`; migs 661 e 666 —
// `mockups/regem-lojas-nos-aplicativos.html`, AP-12 e AP-13).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `bebida-pela-internet-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela
// `bebida-roteiro-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). A data da regra, o que já vale e o que
// ainda se pode escolher vêm delas: aqui nada faz a conta. O cardápio é o de exemplo do `cardapio-para-voce.mjs`, com a bebida posta por cima no
// formato do servidor, e as frases ao cliente são as gravadas. Os nomes e os números são inventados.
import { readFileSync } from 'node:fs';
import { doServidor, palco as oPalco, quemAtende } from './aplicativos-palco.mjs';
import { MENU, TOKEN } from './cardapio-para-voce.mjs';

export { deQuais, envios, segurar, tocar, vezes } from './aplicativos-palco.mjs';

export const R = JSON.parse(readFileSync(new URL('./bebida-pela-internet-respostas.json', import.meta.url), 'utf8'));

const BASE = '/lojas-nos-aplicativos/bebida';
export const QUADRO = `GET ${BASE}`;
export const O_PIN = `GET ${BASE}/pin`;
export const ESCOLHER = `POST ${BASE}/escolha`;
export const MARCAR = `POST ${BASE}/produtos/:id`;
export const A_VIA = `POST ${BASE}/via`;
export const CARDAPIO = `/c/${TOKEN}?tema=fluxo`;

const PERM = { loja: { ver: true, criar: true, editar: true, excluir: true } };
const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Helena Prado', perm: PERM },
  gerente: { cat: 'gerente', perfil: 'gerente', nome: 'Marina Lopes', uni: 'loja-norte', perm: PERM },
  /** Vê o cadastro, e não a parte da bebida. */
  supervisao: { cat: 'supervisao', perfil: 'supervisao', nome: 'Rafael Nunes', uni: 'loja-norte', perm: PERM },
};

export const servidor = (mudou = {}) => ({
  quem: 'presidente',
  quadro: R['quadro · presidente'],
  pin: R['pin · com o PIN'],
  /** O que o cardápio digital faz com a bebida, quando a tela é a do cliente. */
  menu: null,
  ...doServidor(),
  ...mudou,
});

/** O cardápio do cliente, como o servidor o monta em cada escolha (`cardapio.service.ts`): `como` é o do quadro. */
export function menuCom(como) {
  const base = { ...MENU, tipos: { delivery: true, retirada: true, local: false }, abertoPorTipo: { entrega: true, retirada: true, local: false } };
  const cerveja = { ...MENU.produtos[2], id: '55555555-5555-4555-8555-555555555555', nome: 'Cerveja long neck', descricao: 'Bem gelada.', precoVenda: 12.9 };
  if (como === 'fora') return { ...base, loja: { ...base.loja, bebidaSoNaLoja: R['depois · fora do cardápio digital'].cliente } };
  const aviso = R[como === 'so_retirada' ? 'depois · só para retirar' : 'quadro · presidente'].cliente;
  return { ...base, produtos: [...base.produtos, { ...cerveja, bebidaAlcoolica: { aviso, soRetirada: como === 'so_retirada' } }] };
}

const atender = quemAtende({
  respostas: R,
  raiz: BASE,
  deSempre: { [QUADRO]: (S) => S.quadro, [O_PIN]: (S) => S.pin },
  doApp: {
    'GET /modulos/meus': () => ({ mister: true }),
    'GET /produtos': () => [],
    'GET /produtos/categorias': () => [],
    'GET /produtos/ifood-pelo-orzuni': () => ({ ligado: true }),
    'GET /produtos/precos-na-99': () => ({ ligado: true }),
    [`GET /publico/cardapio/${TOKEN}`]: (S) => S.menu,
  },
  daParte: [ESCOLHER, MARCAR, A_VIA],
  // Cada gravação devolve a tela inteira de novo, e é ela que a leitura seguinte mostra.
  guardar: (S, r) => {
    if (r.bebidas) S.quadro = r;
  },
  // O resto do cardápio público responde um objeto vazio, como nos roteiros dele.
  semRota: (rota) => (rota.startsWith('GET /publico/') ? { status: 200, corpo: {} } : undefined),
});

export const palco = (meios) => oPalco(meios, { arquivo: 'bebida-pela-internet.mjs', atender, pessoas: PESSOAS, servidor, caminho: '/produtos?aba=bebida', espera: '#bebida-titulo' });
