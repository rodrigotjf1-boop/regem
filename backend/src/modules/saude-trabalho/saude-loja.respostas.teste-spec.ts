// SÓ PARA SPECS: as respostas que o roteiro de tela da parte "Loja" e dos acidentes (`frontend/roteiros/saude-loja.mjs`) usa no lugar do
// servidor (ERR-1919; `common/respostas-do-roteiro.teste-spec.ts`). Cada uma é o que a porta da API devolveu de verdade, e `chamadas` diz com
// que corpo: a simulação só devolve a resposta à tela que manda o mesmo. Para gravar de novo, a spec inteira (`saude-trabalho-pg.spec.ts`)
// com GRAVAR_RESPOSTAS=1 e TEST_PG_URL.
//
// A ordem importa. Na loja, cada parte começa na do desenho e volta a ela; o que não se desfaz fica por último. O acidente é uma história só,
// da noite em que o caso abriu ao que mudou depois, e as outras pessoas entram no fim, para a lista ter um caso de cada situação.
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { RESPOSTAS_DO_DESENHO } from './acidente-pg.teste-spec';
import type { BancoDaSaude } from './banco-da-saude.teste-spec';
import { HOJE_DO_DESENHO as HOJE } from './equipe-do-desenho.teste-spec';
import { CASO_DO_DESENHO, NUMERO_DO_DESENHO } from './loja-do-desenho.teste-spec';
import { envio, FOTO, gravadorDaPorta, toque, type portaDeTeste } from './porta-comum.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

type Porta = ReturnType<typeof portaDeTeste>;
type Gravador = ReturnType<typeof gravadorDaPorta>;

const S = '/saude-trabalho';
const L = `${S}/loja`;
const A = `${S}/acidentes`;
const PIN = '482913';
/** O que a pessoa acrescentou ao texto do contador antes de mandar. */
const ACRESCENTADO = '\n\nO telefone da loja é o de sempre.';

/** Os botões que a tela mostra: a chamada leva o alvo deles, como ela faz. */
const botoesDaLoja = (l: any): any[] => [...l.itens.flatMap((x: any) => [...x.gaveta.partes.flatMap((p: any) => p.linhas), { botoes: x.gaveta.pe }]), ...l.acoes.linhas].flatMap((x: any) => x.botoes);
const alvoNaLoja = (l: any, fazer: string): string => botoesDaLoja(l).find((b) => b.fazer === fazer).alvo;

export async function gravarRespostasDaLoja(banco: BancoDaSaude, porta: Porta): Promise<void> {
  const g = gravadorDaPorta('saude-loja-respostas.json', porta.pedir);
  await banco.limpar();
  await aLoja(banco, porta, g);
  await aLojaNova(banco, g);
  await banco.limpar();
  await osAcidentes(banco, porta, g);
  g.guardar('chamadas', g.chamadas);
}

// ─── A loja ─────────────────────────────────────────────────────────────────

async function aLoja(banco: BancoDaSaude, porta: Porta, { certo, recusa }: Gravador): Promise<void> {
  const { pedir } = porta;
  const { presidente: P, gerente: G, gerenteDoNorte: GN, gente } = await banco.lojasDoDesenho();
  const { diego, dora, sofia, teo } = gente;
  await banco.comPin(P, PIN);
  await banco.whatsapp('cloud', 'aprovado');
  await banco.q(`update colaborador set telefone = '21900000001' where id = $1`, [teo]);
  const [centro, norte] = [banco.centro.id, banco.norte.id];
  const naLoja = (nome: string, oque: string, corpo: object, ...ids: string[]) => certo(nome, P, `POST ${L}/:loja/${oque}`, { vai: [centro, ...ids], corpo });
  const agora = async (): Promise<any> => (await pedir(P, `GET ${L}`, { consulta: { loja: centro } })).corpo;

  const l = await certo('loja', P, `GET ${L}`, { consulta: { loja: centro } });
  await certo('loja · norte', P, `GET ${L}`, { consulta: { loja: norte } });
  await certo('loja · gerente', G, `GET ${L}`);
  await recusa('recusa · loja de outra', 'LOJA_NAO_ENCONTRADA', G, `GET ${L}`, { consulta: { loja: norte } });
  await certo('pin', P, `GET ${L}/pin`);
  await certo('pin · criar', GN, `GET ${L}/pin`);

  // O programa de riscos: revisto, com o papel; a tela velha; e o engano.
  const revisto = () => ({ vai: [centro], corpo: envio({ feitoEm: '2027-02-22', saudeMental: 'sim', ...toque(l.versao) }, FOTO, 'programa.png') });
  const doPrograma = await certo('feito · programa', P, `POST ${L}/:loja/programa`, revisto());
  await recusa('recusa · loja mudou', 'LOJA_MUDOU', P, `POST ${L}/:loja/programa`, revisto());
  await naLoja('desfeito · programa', 'programa/:id/desfazer', {}, alvoNaLoja(doPrograma.loja, 'desfazer_programa'));

  // Uma ação dele: anotada, a palavra que não entra, feita com foto, e tirada.
  const acao = (oQue: string) => ({ oQue, quem: teo, ate: '2027-03-10', pedido: randomUUID() });
  const { anotacao: tapete } = await naLoja('feito · ação', 'acoes', acao('Trocar o tapete da entrada'));
  await recusa('recusa · não cabe na ação', 'NAO_CABE_NA_FICHA', P, `POST ${L}/:loja/acoes`, { vai: [centro], corpo: acao('Ver o atestado dela') });
  await naLoja('feito · ação feita', 'acoes/:id/feita', envio({ dia: HOJE }, FOTO, 'tapete.png'), tapete);
  const semAcao = await naLoja('desfeito · ação', 'acoes/:id/desfazer', {}, tapete);

  // A pessoa da prevenção: o PIN errado, o certo, a confirmação dela no celular, o curso, e o engano.
  const nomear = (pin: string) => ({ pessoa: teo, de: l.dialogos.nomear.de, pin, ...toque(semAcao.loja.versao) });
  await recusa('recusa · PIN errado', 'PIN_ERRADO', P, `POST ${L}/:loja/nomeacao`, { vai: [centro], corpo: nomear('111111') });
  const { anotacao: nomeada } = await naLoja('feito · nomeação', 'nomeacao', nomear(PIN));
  await certo('mandado · pedir a confirmação', P, `POST ${S}/pessoas/:id/pedir`, { vai: [teo], corpo: {} });
  const pagina = [porta.codigoDaMensagem()];
  await certo('página · nomeação', null, 'GET /publico/trabalhador/:codigo/saude', { vai: pagina });
  await certo('página · nomeação confirmada', null, 'POST /publico/trabalhador/:codigo/saude/:que/:id/confirmar', { vai: [...pagina, 'nomeacao', nomeada], corpo: {} });
  await naLoja('feito · treino da prevenção', 'nomeacao/:id/treino', { dia: '2027-02-20' }, nomeada);
  await naLoja('desfeito · nomeação', 'nomeacao/:id/desfazer', {}, nomeada);

  // Quem usou a máquina sem o treino faz agora.
  const dele = (await agora()).dialogos.pessoas.find((x: any) => x.id === teo);
  const doTreino = await certo('feito · treino da máquina', P, `POST ${S}/pessoas/:id/treino`, { vai: [teo], corpo: { treino: 'moedor', dia: HOJE, ensinou: 'Rafael', ...toque(dele.versao) } });
  await certo('loja · depois do treino', P, `GET ${L}`, { consulta: { loja: centro } });
  const [que, anotacao] = doTreino.anotacao.split('/');
  await pedir(P, `POST ${S}/pessoas/:id/desfazer`, { vai: [teo], corpo: { que, anotacao } });

  // O texto que promete pressa: não vai mais ao ar; e, com ele segurado de novo, publicar assim mesmo.
  const segurado = alvoNaLoja(l, 'desistir_texto');
  const [texto] = await banco.q('select * from sst_texto where id = $1', [segurado]);
  delete texto.ordem; // quem diz é o banco
  await naLoja('feito · texto desistido', 'textos/:id', { decisao: 'desistiu' }, segurado);
  await banco.q('delete from sst_texto where id = $1', [segurado]);
  await banco.novo('sst_texto', texto);
  await naLoja('feito · texto liberado', 'textos/:id', { decisao: 'publicou' }, segurado);

  // O que vira tarefa, e o aviso no mural, até a Dora dizer que leu.
  await naLoja('feito · foto pedida', 'saida/foto', {});
  const daVistoria = await naLoja('feito · vistoria', 'vistoria', {});
  const { anotacao: aviso } = await naLoja('feito · mural', 'mural', toque(daVistoria.loja.versao));
  await naLoja('feito · lembrar', 'mural/:id/lembrar', {}, aviso);
  const dela = porta.sessaoDe(dora);
  const { itens } = await certo('minha · aviso', dela, 'GET /minha-saude');
  await certo('minha · aviso confirmado', dela, 'POST /minha-saude/:que/:id/confirmar', { vai: ['aviso', itens.find((x: any) => x.que === 'aviso').id], corpo: {} });

  // Na Norte, a câmara fria.
  const camara = await certo('feito · entraram', P, `POST ${L}/:loja/camara`, { vai: [norte], corpo: { quem: [diego, sofia], pedido: randomUUID() } });
  await certo('feito · saíram', P, `POST ${L}/:loja/camara/:id/sairam`, { vai: [norte, camara.anotacao], corpo: {} });

  // Os ajustes da loja e do acidente.
  const { versao } = await certo('ajustes', P, `GET ${S}/ajustes`);
  const mudou = { maquinaSoTreinado: false, lembrarPausa: false, gerenteVeAcidentes: false, segurarPressa: false, canalDenuncia: 'canal@escuta.exemplo' };
  await certo('ajustes · salvos', P, `POST ${S}/ajustes`, { corpo: { versao, ...mudou } });
  await banco.novo('mister_aviso_regra', { tenant_id: banco.T, tipo: 'saude_acidente', ligado: false });
  await certo('ajustes · prazo desligado', P, `GET ${S}/ajustes`);
}

/** A loja em que nada foi anotado ainda, e a que chegou a 51 pessoas. É a única de outra empresa. */
async function aLojaNova(banco: BancoDaSaude, { certo }: Gravador): Promise<void> {
  const nova = await banco.loja(banco.T2, 'Loja Nova');
  const u: AuthUser = await banco.usuario(banco.T2, 'Paula Presidente', 'presidente', null);
  const ver = (nome: string) => certo(nome, u, `GET ${L}`, { consulta: { loja: nova.id } });
  const todoDia = (nome: string, ligado: boolean) => certo(nome, u, `POST ${L}/:loja/saida/todo-dia`, { vai: [nova.id], corpo: { ligado } });
  await ver('loja · primeira vez');
  await todoDia('feito · todo dia', true);
  await todoDia('feito · sem todo dia', false);
  for (let n = 1; n <= 51; n++) await banco.pessoa(banco.T2, `Pessoa ${n}`, nova);
  await ver('loja · com 51 pessoas');
}

// ─── Os acidentes ───────────────────────────────────────────────────────────

async function osAcidentes(banco: BancoDaSaude, { pedir }: Porta, { certo, recusa, varias, guardar }: Gravador): Promise<void> {
  const { q, T } = banco;
  const { presidente: P, gerente: G, gente } = await banco.lojasDoDesenho();
  const { ana, bia, caique, dora, nilo, rafael } = gente;
  await banco.comPin(P, PIN);
  await banco.whatsapp('cloud', 'aprovado');
  const [centro, norte] = [banco.centro.id, banco.norte.id];
  const ver = (nome: string, id: string, u = P) => certo(nome, u, `GET ${A}/:id`, { vai: [id] });
  const lido = async (id: string): Promise<any> => (await pedir(P, `GET ${A}/:id`, { vai: [id] })).corpo;
  const noCaso = (nome: string, oque: string, corpo: object, ...ids: string[]) => certo(nome, P, `POST ${A}/:id/${oque}`, { vai: ids, corpo });
  const oCaso = (pessoa: string, dia: string, loja = centro) => ({ corpo: { loja, pessoa, dia, pedido: randomUUID() } });
  const aberto = async (pessoa: string, dia: string, loja = centro): Promise<any> => (await pedir(P, `POST ${A}`, oCaso(pessoa, dia, loja))).corpo.caso;
  const naLoja = { consulta: { loja: centro } };

  await certo('acidentes · nenhum', P, `GET ${A}`);
  await certo('quem', P, `GET ${A}/quem`, naLoja);
  await certo('quem · norte', P, `GET ${A}/quem`, { consulta: { loja: norte } });
  await certo('quem · gerente', G, `GET ${A}/quem`);

  // A noite: o caso, com quem e quando, e as perguntas depois.
  const { id, versao: doComeco } = (await certo('feito · abrir', P, `POST ${A}`, oCaso(bia, CASO_DO_DESENHO.dia))).caso;
  await recusa('recusa · já aberto', 'JA_ABERTO', P, `POST ${A}`, oCaso(bia, CASO_DO_DESENHO.dia));
  await certo('equipe · com o acidente', P, `GET ${S}`);
  await certo('loja · com o acidente', P, `GET ${L}`, naLoja);
  const { hora, onde, fazia, viu, ...depois } = RESPOSTAS_DO_DESENHO;
  // Sem ninguém no escritório do contador, por aqui não sai: a tela diz o que falta, e o texto fica para copiar.
  await noCaso('feito · perguntas, sem quem receba', 'ficha', { hora, onde, fazia, viu, versao: doComeco }, id);
  const celia = await banco.noEscritorio('Célia Contadora');
  await noCaso('feito · perguntas', 'ficha', { hora, onde, fazia, viu, versao: (await lido(id)).versao }, id);
  await recusa('recusa · não cabe na ficha', 'NAO_CABE_NA_FICHA', P, `POST ${A}/:id/ficha`, { vai: [id], corpo: { fazia: 'Está de atestado, e a culpa foi dela', versao: (await lido(id)).versao } });
  const comFoto = await noCaso('feito · foto do lugar', 'foto', envio({}, FOTO, 'fritadeira.png'), id);
  await noCaso('feito · foto apagada', 'fotos/:foto/tirar', {}, id, comFoto.caso.ficha.fotos[0].id);

  // De manhã, com o ponto daquela noite já no Regem: a parte do corpo, onde e a que horas ela foi atendida, e os dias que ficou fora.
  for (const [tipo, bateu] of [['entrada', '16:02'], ['intervalo_inicio', '18:30'], ['intervalo_fim', '19:30']] as const) await banco.bateu(bia, banco.centro, tipo, `${CASO_DO_DESENHO.dia}T${bateu}`);
  await banco.fora(T, bia, '2027-02-23', 2);
  const { caso: completo } = await noCaso('feito · completar', 'ficha', { ...depois, versao: (await lido(id)).versao }, id);
  await noCaso('feito · dias parados', 'afastamento', { afastamento: completo.dialogos.afastamento[0].id, versao: completo.versao }, id);
  const { caso: pronto } = await noCaso('feito · com a luva', 'ficha', { equipamento: 'estava', versao: (await lido(id)).versao }, id);
  await recusa('recusa · caso mudou', 'CASO_MUDOU', P, `POST ${A}/:id/ficha`, { vai: [id], corpo: { equipamento: 'sem', versao: doComeco } });

  // O contador, com o PIN: duas pessoas, a que saiu da lista, e só a Célia. O papel sai pelo relógio do banco; aqui, na manhã do desenho.
  const ivo = await banco.noEscritorio('Ivo Auxiliar');
  await ver('caso · duas pessoas recebem', id);
  await q('update pacote_pessoa set removida_em = clock_timestamp(), email = null, whatsapp = null, confirmado_em = null where id = $1', [ivo]);
  const mandar = (quem: string[], pin = PIN) => ({ texto: `${pronto.dialogos.mandar.texto}${ACRESCENTADO}`, pessoas: quem, pin, ...toque(pronto.versao) });
  await recusa('recusa · quem recebe mudou', 'QUEM_RECEBE_MUDOU', P, `POST ${A}/:id/mandar`, { vai: [id], corpo: mandar([celia, ivo]) });
  await recusa('recusa · PIN errado no caso', 'PIN_ERRADO', P, `POST ${A}/:id/mandar`, { vai: [id], corpo: mandar([celia], '111111') });
  const mandado = await noCaso('feito · mandado', 'mandar', mandar([celia]), id);
  await q(`update pacote_avulso set criado_em = '2027-02-23T11:19:00Z' where tenant_id = $1`, [T]);
  await q(`update pacote_recado set fechado_em = '2027-02-23T11:20:00Z' where tenant_id = $1 and fechado_em is not null`, [T]);
  const comEle = await lido(id);
  guardar('feito · mandado', { ...mandado, caso: comEle });
  await certo('papel do caso', P, `GET ${A}/:id/papeis/:papel`, { vai: [id, comEle.papeis[0].chave] });

  // O número fecha o caso, e o que falhou vira ação da loja.
  const { caso: comNumero } = await noCaso('feito · número', 'numero', { numero: NUMERO_DO_DESENHO, dia: HOJE, versao: comEle.versao }, id);
  const gancho = { oQue: 'Subir o gancho da fritadeira', quem: rafael, ate: '2027-03-05' };
  await noCaso('feito · causa', 'causa', { oQueFalhou: 'O cesto novo é mais pesado, e o gancho fica baixo.', acoes: [gancho], ...toque(comNumero.versao) }, id);
  const treinar = (await lido(id)).fazer.find((x: any) => x.chave === 'treinar').botoes[0].alvo;
  await certo('feito · ação do caso', P, `POST ${L}/:loja/acoes`, { vai: [centro], corpo: { oQue: treinar, quem: dora, ate: '2027-03-05', pedido: randomUUID() } });
  await ver('caso · depois da ação', id);
  await certo('loja · com as ações do acidente', P, `GET ${L}`, naLoja);

  // Um caso de cada situação: a Ana com o contador, o Nilo com o prazo passado, o Caíque comunicado na Norte e a Dora por engano.
  const daAna = await aberto(ana, '2027-02-22');
  const envioDela = await pedir(P, `POST ${A}/:id/mandar`, { vai: [daAna.id], corpo: { texto: daAna.dialogos.mandar.texto, pessoas: [celia], pin: PIN, ...toque(daAna.versao) } });
  expect(envioDela.corpo.caso.momento).toBe('com_contador');
  await q(`update pacote_avulso set criado_em = '2027-02-23T11:29:00Z' where de_id = $1`, [daAna.id]);
  await q(`update pacote_recado r set fechado_em = '2027-02-23T11:30:00Z' from pacote_avulso v where v.id = r.avulso_id and v.de_id = $1`, [daAna.id]);
  const doNilo = await aberto(nilo, '2027-02-17');
  const doCaique = await aberto(caique, '2027-01-12', norte);
  const guardarNumero = (caso: any, numero: string) => ({ vai: [caso.id], corpo: { numero, dia: '2027-01-13', versao: caso.versao } });
  await pedir(P, `POST ${A}/:id/numero`, guardarNumero(doCaique, '2027.0113.0007'));
  const daDora = await aberto(dora, '2027-02-20');
  await recusa('recusa · número de outro caso', 'NUMERO_DE_OUTRO_CASO', P, `POST ${A}/:id/numero`, { vai: [doNilo.id], corpo: { numero: NUMERO_DO_DESENHO, dia: HOJE, versao: doNilo.versao } });
  await ver('caso · prazo passado', doNilo.id);
  await ver('caso · aberto por engano', daDora.id);
  await noCaso('feito · caso tirado', 'desfazer', {}, daDora.id);
  const filtros = ['', 'situacao=comunicar', 'situacao=com_contador', 'situacao=comunicado', 'situacao=desfeito', `loja=${norte}`, 'busca=bia', 'busca=cozinh', `situacao=comunicado&loja=${centro}`, 'busca=ninguém assim'];
  await varias('acidentes', P, `GET ${A}`, filtros.map((x) => [x, { consulta: Object.fromEntries(new URLSearchParams(x)) }]));

  // A gerência: só a loja dela, sem o que foi aberto por engano. O que ela tira da lista sai da vista dela.
  await certo('acidentes · gerente', G, `GET ${A}`);
  await ver('caso · gerente', id, G);
  const doRafael = await aberto(rafael, '2027-02-21');
  await ver('caso · aberto por engano na loja', doRafael.id, G);
  await certo('feito · caso tirado pela gerência', G, `POST ${A}/:id/desfazer`, { vai: [doRafael.id], corpo: {} });
  await recusa('recusa · caso que não existe', 'CASO_NAO_ENCONTRADO', G, `GET ${A}/:id`, { vai: [doCaique.id] });
  await noCaso('feito · número tirado', 'numero/desfazer', {}, id);
  await banco.novo('sst_ajuste', { tenant_id: T, gerente_ve_acidentes: false });
  await recusa('recusa · acidentes fechados', 'ACIDENTES_FECHADOS', G, `GET ${A}`);
}
