// O QUE O SERVIDOR RESPONDE EM "ARRUMAR NOS APLICATIVOS", para o roteiro de tela (`frontend/roteiros/lojas-nos-aplicativos.mjs`): a loja do
// desenho (`mockups/regem-lojas-nos-aplicativos.html`) com um assunto de cada, e uma rede com nomes compridos e milhões. Cada chamada fica em
// `lojas-nos-aplicativos-respostas.json`; em toda rodada esta spec confere que os campos guardados continuam os de agora (V47, ERR-1919). Para
// gravar de novo: GRAVAR_RESPOSTAS=1 com TEST_PG_URL. A recusa e a falha de dentro passam pelo filtro de verdade.
//
// O dia da loja é sempre o de amanhã (a semente diz por quê), e o que o banco carimba é de hoje: o roteiro lê as datas daqui, e nunca as escreve.
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user';
import { MOTIVO_FORA_DE_VENDA } from '../../common/fora-de-venda';
import { somarDias } from '../../common/horario-da-data';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { inserir } from '../compras-prontas/compras-prontas.semente.teste-spec';
import { abrirABancada, as, DIA, DIA_DA_SEMANA, doZero, pelaPorta, PIN, PIN_ERRADO, portasDa, recusaPelaPorta as recusa, SEMANA, turnosDoIfood, URL_PG, type Bancada, type Casa, type Portas } from './aplicativos.semente.teste-spec';
import type { Quadro } from './quadro';

/* eslint-disable @typescript-eslint/no-explicit-any */

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('aplicativos-roteiro-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

/** O domingo do iFood abre duas horas antes. */
const COM_O_DOMINGO_ERRADO = turnosDoIfood(SEMANA.map((h) => (h.dia === 0 ? { ...h, abre: '09:00' } : h)));
const PAUSADA_LA = () => [{ id: 'p1', descricao: 'Pausa', inicio: as('08:00').toISOString(), fim: as('23:00').toISOString() }];

descrever('as respostas que o roteiro de "Arrumar nos aplicativos" usa (Postgres)', () => {
  let b: Bancada;
  let p: Portas;
  let casa: Casa;
  let loja: string;
  let helena: AuthUser;
  let marina: AuthUser;
  const guardar = URL_PG ? respostasDoRoteiro('lojas-nos-aplicativos-respostas.json') : () => undefined;

  beforeAll(async () => {
    b = await abrirABancada('aplicativos_roteiro');
  }, 180_000);
  afterAll(() => b?.fechar(), 60_000);

  const olhar = (hhmm: string, u: AuthUser = helena, dia = DIA) => p.quadro.reler(u, loja, as(hhmm, dia));
  const da = (q: Quadro, assunto: string) => {
    const l = q.linhas.find((x) => x.assunto === assunto);
    if (!l) throw new Error(`a tela não tem ${assunto}: ${q.linhas.map((x) => x.assunto)}`);
    return l;
  };
  const assuntos = (q: Quadro | null) => q!.linhas.map((l) => l.assunto);

  it('a loja do desenho: um assunto de cada, as recusas, e cada um arrumado até ficar tudo certo', async () => {
    Object.assign(b.falsos, doZero());
    p = portasDa(b);
    casa = await b.novaEmpresa({ lojas: ['Loja Norte'] });
    loja = casa.lojas[0];
    helena = await casa.pessoa('Helena Prado', 'presidente', { pin: true });
    marina = await casa.pessoa('Marina Lopes', 'gerente', { unidade: loja });

    guardar('disponível', { ligado: true });
    // Antes da primeira leitura, a tela não diz que está tudo certo.
    guardar('quadro · ainda não olhei', await p.quadro.ler(helena, loja, as('10:30')));

    const novo = (nome: string, codigo: string, preco: number, mais: Partial<Parameters<Casa['produto']>[0]> = {}) => casa.produto({ nome, codigo, preco, ifood: preco, na99: preco, ...mais });
    const salada = await novo('Salada de frango', '5', 28.9);
    const pudim = await novo('Pudim de leite', '10', 12.9);
    const suco = await novo('Suco de laranja', '20', 9.9);
    const file = await novo('Filé à parmegiana', '30', 46.9);
    const pernil = await novo('Pernil acebolado', '40', 34.9);
    const torta = await casa.produto({ nome: 'Torta de limão', codigo: '50', preco: 14.9 });
    for (let i = 1; i <= 28; i++)
      await casa.venda(loja, as('12:10', somarDias(DIA, -i)), 'ifood', [
        { produto: file, quantidade: 1, preco: 46.9 }, { produto: suco, quantidade: 2, preco: 9.9 }, ...(i <= 20 ? [{ produto: pernil, quantidade: 2, preco: 34.9 }] : []), { produto: pudim, quantidade: 1, preco: 12.9 },
      ]);
    for (let i = 1; i <= 12; i++) await casa.venda(loja, as('20:10', somarDias(DIA, -i)), '99food', [{ produto: file, quantidade: 1, preco: 44.9 }]);
    b.falsos.totem.add(loja);

    // O suco acabou, foi pausado à mão no totem, e voltou ao estoque.
    await casa.estoque(suco, true);
    await p.produto.pausaDoCanal(casa.t, suco, 'gogem', true, { id: helena.colaboradorId!, perfil: 'presidente' }, loja);
    await p.achados.rever(casa.t, loja, as('09:00'));
    await casa.estoque(suco, false);
    await casa.estoque(salada, true, undefined, MOTIVO_FORA_DE_VENDA);
    await casa.estoque(pudim, true);
    await casa.estoque(torta, true);
    /** A torta só está na TV: a hora em que ela acabou é a do dia da loja, e não a do banco. */
    const acabouATorta = () =>
      b.q(`do $$ begin perform set_config('regem.sync', 'on', true); update produto_pausa_estoque set updated_at = '${as('10:00').toISOString()}' where produto_id = '${torta}'; end $$`);
    const passouUmTempo = async () => {
      await casa.passouUmTempo();
      await acabouATorta();
    };
    await acabouATorta();
    await casa.tv(loja, as('09:55'));
    await casa.filasAndaram();
    await p.leitura.contarVendas(casa.t, loja, as('10:40'));
    await inserir(b.q, 'horario_especial', { tenant_id: casa.t, unidade_id: loja, data: somarDias(DIA, 3), nome: 'Aniversário da cidade', funcionamento: 'horario', abre: '11:00', fecha: '16:00', conjunto: 'todos', pausar_canais: false });

    const FOTO = 'https://static.exemplo.dev/prato.jpg';
    b.falsos.cardapio = {
      ifood: { 5: { preco: 28.9, foto: FOTO }, 10: { preco: 12.9, foto: FOTO }, 20: { preco: 9.9, pausado: true, foto: FOTO }, 30: { preco: 46.9, foto: FOTO }, 40: { preco: 34.9 } },
      '99food': { 5: { preco: 28.9, pausado: true, foto: FOTO }, 10: { preco: 12.9, foto: FOTO }, 20: { preco: 9.9, pausado: true, foto: FOTO }, 30: { preco: 44.9, foto: FOTO }, 40: { preco: 34.9 } },
    };
    b.falsos.aberta.ifood = false;
    b.falsos.pausas = PAUSADA_LA();
    b.falsos.turnos = COM_O_DOMINGO_ERRADO;

    const inicio = await olhar('11:06');
    expect(assuntos(inicio).sort()).toEqual(['feriado', 'fora_de_venda', 'foto', 'horario', 'loja_fechada', 'preco', 'sem_estoque', 'tv', 'voltou']);
    guardar('quadro · presidente', inicio);
    guardar('quadro · gerente', await p.quadro.ler(marina, loja, as('11:07')));
    b.falsos.cai = new Set(['ifood:loja', 'ifood:cardapio', 'ifood:horario']);
    const semResposta = await olhar('11:08');
    expect([semResposta.avisos.length, semResposta.linhas.length]).toEqual([1, inicio.linhas.length]);
    guardar('quadro · o iFood não respondeu', semResposta);
    b.falsos.cai = new Set();
    await passouUmTempo();
    await olhar('11:08');

    // ── o PIN ──
    guardar('pin · com o PIN', await p.pin.pagina(helena));
    guardar('pin · sem o PIN', await p.pin.pagina(await casa.pessoa('Otávio Prado', 'presidente')));

    // ── o que não muda nada: as recusas e o que se desfaz ──
    const preco = da(inicio, 'preco');
    const acertar = (o: object = {}, u = helena) => p.comPin.acertar(u, loja, { id: preco.id, de: 4490, para: 4690, pin: PIN, ...o }, as('11:09'));
    guardar('recusa · o PIN errado', await recusa(acertar({ pin: PIN_ERRADO })));
    const teimoso = await casa.pessoa('Caio Prado', 'presidente', { pin: true });
    for (let vez = 1; vez <= 4; vez++) await recusa(acertar({ pin: PIN_ERRADO }, teimoso));
    guardar('recusa · o PIN bloqueado', await recusa(acertar({ pin: PIN_ERRADO }, teimoso)));
    guardar('recusa · o preço mudou', await recusa(acertar({ de: 4390 })));
    const aoLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    guardar('falha · de dentro', pelaPorta(new Error('caiu no meio')));
    aoLog.mockRestore();

    const voltarAAvisar = (l: { ids: string[] }) => p.escolhas.voltarAAvisar(helena, loja, { ids: l.ids }, as('11:10'));
    guardar('de propósito · o preço por 30 dias', await p.escolhas.deProposito(helena, loja, { ids: preco.ids, prazo: '30dias' }, as('11:09')));
    guardar('voltar a avisar · o preço', await voltarAAvisar(preco));
    const fechada = da(inicio, 'loja_fechada');
    guardar('hoje não abre · só hoje', await p.escolhas.hojeNaoAbre(marina, loja, { id: fechada.id, quando: 'hoje' }, as('11:09')));
    await voltarAAvisar(fechada);
    guardar('hoje não abre · até eu dizer', await p.escolhas.hojeNaoAbre(helena, loja, { id: fechada.id, quando: 'ate_eu_dizer' }, as('11:09')));
    guardar('voltar a avisar · a loja', await voltarAAvisar(fechada));
    const doSuco = da(inicio, 'voltou');
    guardar('deixar pausado · o suco', await p.escolhas.deProposito(marina, loja, { ids: doSuco.ids, prazo: 'hoje' }, as('11:09')));
    const deVolta = await voltarAAvisar(doSuco);
    expect(assuntos(deVolta.quadro)).toEqual(assuntos(inicio));

    // ── arrumar, na ordem da lista: a loja demora a aparecer aberta ──
    const [remover, situacao] = [p.orzuni.remover, p.orzuni.situacaoAgora];
    p.orzuni.remover = async () => {
      b.falsos.pausas = [];
      return { ok: true };
    };
    const pedi = await p.arrumar.arrumar(helena, loja, { ids: fechada.ids }, as('11:12'));
    expect(pedi.resultado.como).toBe('indo');
    guardar('abrir · indo', pedi);
    guardar('abrir · ainda indo', await p.arrumar.acompanhar(helena, loja, { ids: fechada.ids }, as('11:12')));
    b.falsos.aberta.ifood = true;
    [p.orzuni.remover, p.orzuni.situacaoAgora] = [remover, situacao];
    const aberta = await p.arrumar.acompanhar(helena, loja, { ids: fechada.ids }, as('11:13'));
    expect([aberta.resultado.como, assuntos(aberta.quadro).includes('loja_fechada')]).toEqual(['feito', false]);
    guardar('abrir · feito', aberta);
    guardar('recusa · já arrumado', await recusa(p.arrumar.arrumar(helena, loja, { ids: fechada.ids }, as('11:14'))));

    /** Pede com um toque, e as filas respondem: tudo certo, ou a 99 não acha o item. */
    const comUmToque = async (assunto: string, nome: string, a99Recusa = false) => {
      const { ids } = da(await p.quadro.ler(helena, loja, as('11:14')), assunto);
      const r = await p.arrumar.arrumar(helena, loja, { ids }, as('11:14'));
      expect([assunto, r.resultado.como]).toEqual([assunto, 'indo']);
      guardar(`${nome} · indo`, r);
      if (a99Recusa) await b.q(`update food99_envio set situacao = 'feito', resultado = 'nao_encontrado', enviado_em = clock_timestamp() where tenant_id = $1 and situacao = 'pendente'`, [casa.t]);
      await casa.filasAndaram();
      return p.arrumar.acompanhar(helena, loja, { ids }, as('11:15'));
    };
    const daSalada = await comUmToque('fora_de_venda', 'pausar a salada');
    guardar('pausar a salada · feito', daSalada);
    const doPudim = await comUmToque('sem_estoque', 'pausar o pudim', true);
    expect([doPudim.resultado.como, da(doPudim.quadro!, 'sem_estoque').onde]).toEqual(['nao_deu', ['99food']]);
    guardar('pausar o pudim · a 99 não achou', doPudim);
    guardar('pausar o pudim · só na 99, feito', await comUmToque('sem_estoque', 'pausar o pudim na 99'));
    guardar('religar · feito', await comUmToque('voltou', 'religar'));

    // ── o preço e a foto, com o PIN ──
    const doPreco = await acertar();
    guardar('preço · indo', doPreco);
    await casa.filasAndaram();
    await passouUmTempo();
    b.falsos.cardapio['99food'][30].preco = 46.9;
    Object.assign(b.falsos.cardapio.ifood[20], { pausado: false });
    Object.assign(b.falsos.cardapio['99food'][20], { pausado: false });
    for (const app of ['ifood', '99food'] as const) for (const codigo of [5, 10]) b.falsos.cardapio[app][codigo].pausado = true;
    guardar('preço · feito', await p.arrumar.acompanhar(helena, loja, { ids: preco.ids }, as('11:15')));

    const daFoto = da(await p.quadro.ler(helena, loja, as('11:15')), 'foto');
    const imagemRef = `https://midia.exemplo.dev/storage/v1/object/public/fotos/${casa.t}/${randomUUID()}.jpg`;
    b.falsos.fotoRecusada = 'A foto é pequena demais para o iFood.';
    guardar('foto · o iFood recusou', await p.comPin.foto(helena, loja, { ids: daFoto.ids, temFoto: false, imagemRef, pin: PIN }, as('11:16')));
    await casa.filasAndaram();
    b.falsos.fotoRecusada = null;
    const soNoIfood = await p.quadro.ler(helena, loja, as('11:17'));
    expect([da(soNoIfood, 'foto').onde, da(soNoIfood, 'foto').visto]).toEqual([['ifood'], { temFoto: true }]);
    guardar('quadro · a foto só falta no iFood', soNoIfood);
    guardar('foto · feito', await p.comPin.foto(helena, loja, { ids: da(soNoIfood, 'foto').ids, temFoto: true, pin: PIN }, as('11:18')));

    // ── a TV, e o que só se muda no Portal ──
    const daTv = da(await p.quadro.ler(helena, loja, as('11:18')), 'tv');
    guardar('TV · indo', await p.arrumar.arrumar(helena, loja, { ids: daTv.ids }, as('11:18')));
    await casa.tv(loja, as('11:19'));
    guardar('TV · feito', await p.arrumar.acompanhar(helena, loja, { ids: daTv.ids }, as('11:19')));
    guardar('já mudei · ainda antigo', await p.escolhas.jaMudei(helena, loja, { id: da(inicio, 'horario').id, em: DIA }, as('11:20')));
    const doFeriado = await p.escolhas.jaMudei(helena, loja, { id: da(inicio, 'feriado').id, em: DIA }, as('11:21'));
    guardar('já mudei · o feriado', doFeriado);
    expect(assuntos(doFeriado.quadro)).toEqual([]);

    // ── a loja inteira pausada, e reaberta ──
    const pausada = await p.pausa.pausar(helena, loja, { aplicativos: ['ifood', '99food'], motivo: 'pedidos', tempo: '30min', pin: PIN }, as('12:00'));
    guardar('pausar a loja · pedida', pausada);
    await b.q(`update pausa_canal set externo_situacao = case canal when 'ifood' then 'aplicada' else 'erro' end, externo_erro = case canal when 'ifood' then null else 'A 99 não respondeu.' end where tenant_id = $1`, [casa.t]);
    const comoFicou = await p.quadro.ler(helena, loja, as('12:01'));
    expect(comoFicou.pausa?.pausados.map((x) => x.situacao)).toEqual(['feita', 'recusada']);
    guardar('quadro · a loja pausada', comoFicou);
    guardar('quadro · gerente, com a loja pausada', await p.quadro.ler(marina, loja, as('12:01')));
    guardar('reabrir · o iFood', await p.pausa.reabrir(marina, loja, { aplicativo: 'ifood' }, as('12:02')));
    guardar('reabrir · a 99', await p.pausa.reabrir(helena, loja, { aplicativo: '99food' }, as('12:03')));

    // ── tudo certo ──
    b.falsos.turnos = turnosDoIfood(SEMANA);
    for (const app of ['ifood', '99food'] as const) b.falsos.cardapio[app][40].foto = FOTO;
    b.falsos.aberta = { ifood: true, '99food': true };
    await passouUmTempo();
    const certo = await olhar('13:30');
    expect([certo.tudoCerto, certo.linhas]).toEqual([true, []]);
    guardar('quadro · tudo certo', certo);

    // ── os ajustes ──
    guardar('ajustes', await p.ajustes.ler(helena));
    guardar('ajustes · salvos', await p.ajustes.salvar(helena, { limitePreco: 100, fotoVende: 0 }));

    // ── a loja que saiu dos aplicativos ──
    await b.q('update orzuni_ligacao set revogada_em = now() where tenant_id = $1', [casa.t]);
    await b.q('update integracao set ativo = false where tenant_id = $1', [casa.t]);
    b.falsos.totem.clear();
    await b.q(`delete from integracao_token_loja where tenant_id = $1`, [casa.t]);
    const sem = await p.quadro.ler(helena, loja, as('14:00'));
    expect(sem.nenhumAplicativo).toBe(true);
    guardar('quadro · nenhum aplicativo', sem);
  });

  it('a loja que nunca abre neste dia: o horário muda com o PIN', async () => {
    Object.assign(b.falsos, doZero());
    p = portasDa(b);
    casa = await b.novaEmpresa({ lojas: ['Loja Norte'] });
    loja = casa.lojas[0];
    helena = await casa.pessoa('Helena Prado', 'presidente', { pin: true });
    b.falsos.aberta.ifood = false;
    b.falsos.pausas = PAUSADA_LA();
    const q = await olhar('11:06');
    guardar('quadro · só a loja fechada', q);
    const r = await p.escolhas.hojeNaoAbre(helena, loja, { id: da(q, 'loja_fechada').id, quando: 'nunca', pin: PIN }, as('11:09'));
    expect((await b.q('select horarios from cardapio_config where unidade_id = $1', [loja]))[0].horarios.find((h: any) => h.dia === DIA_DA_SEMANA)?.ativo ?? false).toBe(false);
    guardar('hoje não abre · nunca neste dia', r);
  });

  it('o gerente pede ao presidente o que só ele acerta, e o presidente vê quem pediu', async () => {
    Object.assign(b.falsos, doZero(), { presidenteRecebe: true });
    p = portasDa(b);
    casa = await b.novaEmpresa({ lojas: ['Loja Norte'] });
    loja = casa.lojas[0];
    helena = await casa.pessoa('Helena Prado', 'presidente', { pin: true });
    marina = await casa.pessoa('Marina Lopes', 'gerente', { unidade: loja });
    const FOTO = 'https://static.exemplo.dev/prato.jpg';
    await casa.produto({ nome: 'Filé à parmegiana', codigo: '30', preco: 46.9, ifood: 46.9, na99: 46.9 });
    await casa.filasAndaram();
    b.falsos.cardapio = { ifood: { 30: { preco: 46.9, foto: FOTO } }, '99food': { 30: { preco: 44.9, foto: FOTO } } };
    b.falsos.turnos = COM_O_DOMINGO_ERRADO;
    await olhar('11:06');
    const antesDePedir = await p.quadro.ler(marina, loja, as('11:06'));
    const pode = (q: Quadro, assunto: string) => da(q, assunto).gaveta.botoes.map((x) => x.rotulo).includes('Pedir ao presidente');
    expect([assuntos(antesDePedir).sort(), pode(antesDePedir, 'preco'), pode(antesDePedir, 'horario')]).toEqual([['horario', 'preco'], true, true]);
    guardar('pedir · o quadro do gerente', antesDePedir);
    const { ids } = da(antesDePedir, 'preco');
    const pediu = await p.escolhas.pedir(marina, loja, { ids }, as('11:07'));
    expect(pode(pediu.quadro!, 'preco')).toBe(false);
    guardar('pedir · feito', pediu);
    guardar('pedir · o quadro do presidente', await p.quadro.ler(helena, loja, as('11:08')));
    b.falsos.presidenteRecebe = false;
    guardar('recusa · o presidente não recebe', await recusa(p.escolhas.pedir(marina, loja, { ids: da(antesDePedir, 'horario').ids }, as('11:09'))));
    guardar('pedir · o quadro sem quem receba', await p.quadro.ler(marina, loja, as('11:09')));
  });

  it('nomes compridos, milhões e duas lojas', async () => {
    Object.assign(b.falsos, doZero());
    p = portasDa(b);
    casa = await b.novaEmpresa({ lojas: ['Loja da Avenida das Palmeiras, esquina com a praça da estação', 'Loja Centro'] });
    loja = casa.lojas[0];
    helena = await casa.pessoa('Helena Prado', 'presidente', { pin: true });
    const cadastro: [nome: string, preco: number, ifood: number, na99: number, como: 'preco' | 'foto' | 'acabou' | 'voltou'][] = [
      ['Banquete de confraternização para quinhentas pessoas com carnes, peixes e frutos do mar', 748_900, 799_900, 789_900.5, 'preco'], ['Coquetel executivo de encerramento com serviço de garçom', 640_000, 640_000, 640_000, 'acabou'],
      ['Costela assada no bafo por dezoito horas com farofa de banana-da-terra', 189.9, 199.9, 199.9, 'voltou'], ['Moqueca capixaba de badejo com camarão-rosa', 219.9, 229.9, 219.9, 'preco'], ['Açaí', 24.9, 24.9, 24.9, 'foto'],
      ['Refrigerante lata 350 ml', 7.5, 8.5, 8.5, 'acabou'], ['Pão de alho artesanal recheado com queijo da serra', 18.9, 21.9, 21.9, 'voltou'], ['Risoto', 58.9, 62.9, 62.9, 'preco'],
    ];
    const ids: string[] = [];
    for (const [i, [nome, preco, ifood, na99]] of cadastro.entries()) ids.push(await casa.produto({ nome, codigo: String(100 + i), preco, ifood, na99 }));
    await casa.filasAndaram();
    for (const l of casa.lojas)
      for (let i = 1; i <= 28; i++) await casa.venda(l, as('12:10', somarDias(DIA, -i)), 'ifood', cadastro.map(([, , ifood], n) => ({ produto: ids[n], quantidade: 2, preco: ifood })));
    for (const [n, [, , , , como]] of cadastro.entries()) if (como === 'acabou') for (const l of casa.lojas) await casa.estoque(ids[n], true, l);
    await casa.filasAndaram();
    for (const l of casa.lojas) await p.leitura.contarVendas(casa.t, l, as('10:40'));
    const FOTO = 'https://static.exemplo.dev/prato.jpg';
    for (const app of ['ifood', '99food'] as const)
      b.falsos.cardapio[app] = Object.fromEntries(
        cadastro.map(([, , ifood, na99, como], i) => {
          const certo = app === 'ifood' ? ifood : na99;
          return [String(100 + i), { preco: como === 'preco' ? certo * 0.9 : certo, pausado: como === 'voltou', foto: como === 'foto' ? null : FOTO }];
        }),
      );
    b.falsos.aberta = { ifood: false, '99food': false };
    b.falsos.pausas = PAUSADA_LA();
    b.falsos.turnos = COM_O_DOMINGO_ERRADO;
    const q = await p.quadro.reler(helena, null, as('11:06'));
    expect([q.agora.length, q.pausa, q.linhas.length > 20]).toEqual([2, null, true]);
    guardar('quadro · milhões, todas as lojas', q);
  });
});
