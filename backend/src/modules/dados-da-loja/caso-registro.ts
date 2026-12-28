import { AnexoDoCaso, CasoInteiro, naHoraDaLoja, oUltimo } from './caso-lido';
import { NoMeioTempo, asPerguntas, emQue, fraseDoEventoDoCaso, oQueEstavaNele, osPassos, porOndeAvisou, tituloDoCaso, tituloDoQueTinha } from './caso.frases';
import { campos, secao } from './copia-blocos';
import type { FolhaEmPdf } from './copia-pdf';
import { COM_O_ANO, diaComSemana, mil, quandoFoi } from './dados.frases';

// O REGISTRO DO CASO, para guardar por 5 anos (CD-12): o papel que mostra que a loja pensou no assunto, também quando decidiu não avisar. As partes são
// as que a Resolução CD/ANPD 15/2024 pede no art. 10, lida em 27/12/2026: quando a loja soube, o que houve, que dados e de quantas pessoas, o risco, o
// que ela fez, a forma e o conteúdo dos avisos e, sem aviso, o motivo. Função pura: quem lê o banco e desenha é o serviço.

const NOME_DO_ANEXO: Record<AnexoDoCaso['tipo'], string> = { boletim: 'A foto do boletim', aviso: 'A prova do aviso', declaracao: 'O comprovante da ANPD' };
const RESPOSTA = { sim: 'Sim.', nao: 'Não.' } as const;

export function oRegistro(x: CasoInteiro, meio: NoMeioTempo, anexos: readonly AnexoDoCaso[]): FolhaEmPdf {
  // As datas saem com o ano, e quem fez, pelo nome: o papel é lido anos depois, por quem não estava ali.
  const c = { ...x.c, hoje: COM_O_ANO };
  const dia = (d: string | null): string => (d ? diaComSemana(d, COM_O_ANO) : '');
  const hora = (d: Date): string => emQue(naHoraDaLoja(c, d), COM_O_ANO);

  const avisos = x.eventos.filter((e) => e.tipo === 'avisou');
  return {
    titulo: 'Registro do caso',
    sub: [`Caso nº ${c.numero}${c.loja ? `, ${c.loja}` : ''}`, `Tirado em ${dia(x.c.hoje)}.`],
    abertura: 'A loja guarda por 5 anos o que houve, o que ela fez e o que decidiu, mesmo quando não avisa.',
    secoes: [
      ...secao('O que houve', {
        campos: campos(
          ['O caso', tituloDoCaso(c)], ['Loja', c.loja], ['Aconteceu em', c.foiEm ? hora(c.foiEm) : 'Ninguém soube dizer'], ['A loja soube em', hora(c.soubeEm)], ['Quem abriu o caso', c.criadoPorNome],
          ['Quem usava o Regem', c.usavaNome], ['O aparelho no Regem', c.equipamentoNome], ['Contado por quem abriu', c.descricao],
        ),
      }),
      ...secao('O que a loja fez', {
        linhas: [
          ...osPassos(c, x.feitos, { eu: '', presidente: true, desliga: true })
            .filter((p) => p.id !== 'equipe')
            .map((p) => ({ forte: p.titulo, texto: p.feito ? `${p.texto}.` : 'Não está marcado.' })),
          ...anexos.map((a) => ({ forte: NOME_DO_ANEXO[a.tipo], texto: `Guardado no Regem em ${dia(naHoraDaLoja(c, a.em).dia)}.` })),
        ],
      }),
      ...secao(tituloDoQueTinha(c), { linhas: oQueEstavaNele(c, oUltimo(x.eventos, 'fotos'), '').map((l) => ({ forte: l.titulo, texto: `${l.marca}. ${l.texto}.` })) }),
      ...secao('As perguntas da lei', {
        linhas: asPerguntas(c, x.feitos, meio).map((p) => ({ forte: p.titulo, texto: `${p.resposta ? RESPOSTA[p.resposta] : 'Sem resposta.'} O que o Regem sabia: ${p.texto}.` })),
      }),
      ...secao('A decisão', {
        campos: campos(
          ['Decisão', c.decisao === 'avisar' ? 'Avisar' : c.decisao === 'nao_avisar' ? 'Não avisar' : 'Ainda sem decisão'], ['Quem decidiu', c.decididoPorNome], ['Decidido em', dia(c.decididoDia)],
          ['Quem ajudou', c.quemAjudou], ['Por quê', c.motivo], ['Último dia da lei', dia(c.prazos.ultimo)], ['As pessoas, avisadas em', dia(c.avisouPessoasDia)],
          ['Por onde', c.avisouPor ? porOndeAvisou(c.avisouPor) : ''], ['Quantas receberam', c.receberam === null ? '' : mil(c.receberam)], ['A ANPD, avisada em', dia(c.avisouAnpdDia)],
          ['Número da ANPD', c.anpdNumero], ['Dito à ANPD que receberam', dia(c.declarouDia)], ['Completado na ANPD', dia(c.completouDia)],
        ),
      }),
      ...secao(
        'O texto dos avisos',
        ...avisos.flatMap((e) =>
          ((e.detalhe.textos ?? []) as { para: string; texto: string }[]).map((t) => ({
            titulo: `${t.para}, ${dia(e.detalhe.dia)}`, linhas: t.texto.split(/\n+/).map((texto) => ({ texto })),
            nota: 'É o rascunho que o Regem mostrava naquele dia. Quem escreveu e mandou o aviso foi a loja.',
          })),
        ),
      ),
      ...secao('O que aconteceu', { linhas: x.eventos.map((e) => ({ forte: quandoFoi(e.em, c.fuso, COM_O_ANO), texto: fraseDoEventoDoCaso(e, c, COM_O_ANO, '') })) }),
    ],
    rodape: `Caso nº ${c.numero}. O Regem não pôs aqui o nome nem o telefone de nenhum cliente.`,
  };
}
