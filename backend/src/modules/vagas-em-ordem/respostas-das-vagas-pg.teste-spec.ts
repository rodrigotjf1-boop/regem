import { randomUUID } from 'node:crypto';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { recusaPelaPorta } from '../lucro-do-prato/lucro.semente.teste-spec';
import { AGORA, naLoja, URL_PG, type BancoDasVagas, type Desenho } from './banco-das-vagas.teste-spec';
import { codigoDoLink, pecasDasVagas, type PecasDasVagas } from './pecas-das-vagas.teste-spec';

// AS RESPOSTAS QUE A TELA RECEBE, gravadas para o roteiro (`frontend/roteiros/vagas-em-ordem-respostas.json`) e conferidas em toda rodada: o serviço
// de verdade no cenário do desenho. Para gravar de novo: GRAVAR_RESPOSTAS=1 com esta spec.

const PIN = '482615';
/** O telefone, o código do link e o da página nascem outros a cada rodada: no arquivo, são sempre os de exemplo. */
const deExemplo = (x: unknown): unknown =>
  JSON.parse(
    JSON.stringify(x)
      .replace(/wa\.me\/\d+/g, 'wa.me/5521999990000')
      .replace(/(\/|%2F)h(\/|%2F)[A-Za-z0-9_-]{32}/g, '$1h$2CODIGO-DE-EXEMPLO')
      .replace(/loja-[0-9a-f]{8}-[0-9a-f]{3}/g, 'burger-da-praca'),
  );

export function provaDasRespostasDasVagas(banco: BancoDasVagas): void {
  describe('as respostas que o roteiro usa', () => {
    const gravar = URL_PG ? respostasDoRoteiro('vagas-em-ordem-respostas.json') : () => undefined;
    const guardar = (nome: string, x: unknown) => gravar(nome, deExemplo(x));
    let p: PecasDasVagas;
    let d: Desenho;
    let centro: string;
    beforeEach(async () => {
      p = pecasDasVagas(banco);
      d = await banco.desenho();
      centro = banco.centro.id;
    });
    const tela = (u = d.presidente) => p.telas.tela(u, u.unidadeId ?? null, AGORA);
    const ficha = (nome: string, u = d.presidente) => p.telas.ficha(u, u.unidadeId ?? null, d.fichas[nome], ['bru', 'lu', 'mika'].includes(nome) ? d.salao : d.chapa);
    // `avisa` entra na porta: quem convidou recebe o aviso da escolha pelo Mister.
    const convidar = async (nomes: string[]) => ({ ...(await p.convites.convidar(d.gerente, centro, d.chapa, { pedido: randomUUID(), candidatoIds: nomes.map((n) => d.fichas[n]) }, AGORA)), avisa: true });

    it('o mês do desenho: a tela de cada um, as fichas, os textos, o convite e o aviso ao banco de talentos', async () => {
      await banco.oCaminho();
      // Quem já estava no banco de talentos chegou antes destes 30 dias: não conta de novo no caminho.
      await banco.noBanco(34, 'chapa', banco.centro, { recebido_em: naLoja('2027-02-01', '12:00') });
      await banco.comPin(d.presidente, PIN);
      await banco.comTeto(30000);
      await banco.novo('whatsapp_template', { tenant_id: banco.T, nome: 'vaga_aberta', idioma: 'pt_BR', corpo: 'Oi, {{1}}!', status: 'aprovado' });

      const doPresidente = await tela();
      guardar('tela · presidente', doPresidente);
      guardar('tela · gerente', await tela(d.gerente));
      expect(doPresidente.vagas.map((v) => [v.fichas, v.prontas, v.banco])).toEqual([[14, 5, 34], [3, 1, 0]]);
      expect(doPresidente.caminho!.passos.map((x) => x.n)).toEqual([212, 96, 61, 9, 2]);
      for (const nome of ['ariel', 'cris', 'jaci', 'tai', 'kim', 'gabi', 'sam', 'juci', 'bru']) guardar(`ficha · ${nome}`, await ficha(nome));
      guardar('ficha · ariel, gerente', await ficha('ariel', d.gerente));
      guardar('textos · chapa', await p.telas.textos(d.presidente, null, d.chapa));
      guardar('convite · chapa', await p.convites.preparar(d.presidente, null, d.chapa, false, AGORA));
      guardar('convite · mudar', await p.convites.preparar(d.presidente, null, d.chapa, true, AGORA));
      guardar('banco · chapa', await p.banco.preparar(d.presidente, null, d.chapa, AGORA));

      const aviso = { pessoas: 34, frase: 'enviar 34', pin: PIN };
      guardar('recusa · PIN errado', await recusaPelaPorta(p.banco.mandar(d.presidente, null, d.chapa, { ...aviso, pin: '000000' }, AGORA)));
      guardar('recusa · o banco mudou', await recusaPelaPorta(p.banco.mandar(d.presidente, null, d.chapa, { ...aviso, pessoas: 33, frase: 'enviar 33' }, AGORA)));
      guardar('feito · avisou o banco', await p.banco.mandar(d.presidente, null, d.chapa, aviso, AGORA));
    });

    it('a vaga de dia: quem tem menos de 18 fica de fora pela idade que a página pede', async () => {
      await banco.q(`update vaga_aberta set entrada = '10:00', saida = '16:00' where id = $1`, [d.chapa]);
      await banco.q(`update candidato set turno = null where id = $1`, [d.fichas.juci]);
      const juci = await ficha('juci');
      expect(juci.nomeDaSituacao).toBe('A vaga pede 18 anos');
      guardar('ficha · juci, de dia', juci);
    });

    it('convidar, escolher o horário, avisar que não pode, e a página em cada situação', async () => {
      for (const n of ['ariel', 'jaci']) await banco.conversou(d.fichas[n]);
      const feito = await convidar(['ariel', 'jaci', 'rafa', 'juci']);
      expect([feito.convites.filter((c) => c.saiu).length, feito.convites.length, feito.fora.length]).toEqual([2, 3, 1]);
      guardar('feito · convidou', feito);
      guardar('tela · convidou', await tela());
      for (const n of ['ariel', 'rafa']) guardar(`ficha · ${n}, convidada`, await ficha(n));
      const deRafa = feito.convites.find((c) => !c.saiu)!;
      guardar('feito · o link do convite', await p.convites.link(d.gerente, centro, deRafa.id, AGORA));
      guardar('feito · mandei', await p.convites.mandei(d.gerente, centro, deRafa.id, AGORA));

      const saiuPara = async (nome: string) => {
        const [{ telefone }] = await banco.q(`select telefone from candidato where id = $1`, [d.fichas[nome]]);
        return codigoDoLink(p.saidas.find((r) => r.para.endsWith(telefone.slice(-8))));
      };
      const [deAriel, deJaci] = [await saiuPara('ariel'), await saiuPara('jaci')];
      const pagina = await p.escolha.ver(deAriel, AGORA);
      guardar('página · escolher', pagina);
      expect(pagina.horarios).toHaveLength(4);
      const tresEMeia = pagina.horarios[0].id;
      const marcado = await p.escolha.escolher(deAriel, tresEMeia, AGORA);
      expect(marcado.marcado).toBe('quarta, 14/04, às 15:30');
      guardar('página · marcado', marcado);
      guardar('recusa · o horário já é de outra pessoa', await recusaPelaPorta(p.escolha.escolher(deJaci, tresEMeia, AGORA)));
      guardar('página · avisado', await p.escolha.naoPosso(deJaci, AGORA));
      guardar('página · encerrado', await p.escolha.ver('codigo-que-nao-existe-de-verdade-1', AGORA));
      guardar('ficha · ariel, marcada', await ficha('ariel'));
      guardar('ficha · jaci, não pode', await ficha('jaci'));
      guardar('feito · respondeu', await p.convites.responder(d.gerente, centro, d.chapa, d.fichas.dani, { pedido: randomUUID() }, AGORA));
      guardar('recusa · tirar o horário de alguém', await recusaPelaPorta(p.horarios.tirar(d.gerente, centro, tresEMeia, AGORA)));
    });

    it('abrir, mudar e fechar a vaga, o texto que a lei não deixa, os horários e os ajustes', async () => {
      const caixa = { lojaId: centro, funcao: 'caixa', dias: ['seg', 'ter'], entrada: '10:00', saida: '16:00' };
      const aberta = await p.abertas.abrir(d.presidente, null, caixa, AGORA);
      guardar('feito · abriu a vaga', aberta);
      guardar('recusa · já está aberta', await recusaPelaPorta(p.abertas.abrir(d.presidente, null, { ...caixa, saida: '17:00' }, AGORA)));
      guardar('feito · mudou a vaga', await p.abertas.mudar(d.presidente, null, aberta.id, { versao: 1, dias: ['seg'], entrada: '10:00', saida: '15:00' }, AGORA));
      guardar('recusa · a vaga mudou', await recusaPelaPorta(p.abertas.mudar(d.presidente, null, aberta.id, { versao: 1, dias: ['ter'], entrada: '10:00', saida: '14:00' }, AGORA)));
      guardar('recusa · o texto que a lei não deixa', await recusaPelaPorta(p.abertas.guardarTexto(d.presidente, null, d.chapa, { versao: 1, texto: 'Procuro rapaz até 30 anos, com boa aparência, para a chapa.' }, AGORA)));
      guardar('feito · guardou o texto', await p.abertas.guardarTexto(d.presidente, null, d.chapa, { versao: 1, texto: 'Fazer os lanches na chapa, de sexta a domingo, à noite.' }, AGORA));
      guardar('feito · fechou a vaga', await p.abertas.fechar(d.presidente, null, aberta.id, { versao: 2 }, AGORA));
      guardar('feito · abriu horários', await p.horarios.abrir(d.gerente, centro, { lojaId: centro, dia: '2027-04-16', aPartir: '15:00', quantas: 4 }, AGORA));
      const [livre] = (await tela()).horarios.filter((h) => !h.quem);
      guardar('feito · tirou o horário', await p.horarios.tirar(d.gerente, centro, livre.id, AGORA));
      guardar('feito · os ajustes', await p.ajustes.mudar(d.presidente, { versao: 0, peso: 'experiencia', diasSemResposta: 5 }, AGORA));
      guardar('recusa · os ajustes mudaram', await recusaPelaPorta(p.ajustes.mudar(d.presidente, { versao: 0, lembrete: 'vespera' }, AGORA)));
    });

    it('as telas sem alguma coisa: sem horário livre, a função aberta sem os dias, nenhuma ficha, nenhuma vaga e sem a Página de vagas', async () => {
      await banco.q(`update entrevista_horario set cancelado_em = $2 where tenant_id = $1 and convite_id is null`, [banco.T, naLoja('2027-04-11', '10:00')]);
      guardar('tela · sem horário', await tela());
      guardar('recusa · sem horário', await recusaPelaPorta(convidar(['ariel'])));
      await banco.q(`update vaga_aberta set fechada_em = $2 where id = $1`, [d.chapa, naLoja('2027-04-11', '10:00')]);
      guardar('tela · falta dizer os dias', await tela());
      await banco.q(`delete from candidato where tenant_id = $1`, [banco.T]);
      guardar('tela · nenhuma ficha', await tela());
      await banco.q(`update vaga_aberta set fechada_em = $2 where tenant_id = $1 and fechada_em is null`, [banco.T, naLoja('2027-04-11', '10:00')]);
      await banco.q(`update vaga_pagina set funcoes = (select jsonb_agg(f || '{"aberta": false}') from jsonb_array_elements(funcoes) f) where tenant_id = $1`, [banco.T]);
      guardar('tela · nenhuma vaga', await tela());
      await banco.q(`delete from vaga_pagina where tenant_id = $1`, [banco.T]);
      guardar('tela · sem a página', await tela());
    });
  });
}
