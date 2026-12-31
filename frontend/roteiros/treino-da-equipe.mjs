// Roteiro de tela — O TREINO DA EQUIPE (migs 649 e 663 — `mockups/regem-salao-e-treino.html`, ST-9 a ST-12): Checklist & registros › Treinos, com
// as aulas de 2 minutos e, à parte, o curso que a lei pede; a aula e os recados de quem trabalha, em Tarefas e no Mural; e, no Salão, a lista da
// noite, a pergunta de uma cobrança e a reclamação do som. As respostas são as do servidor (`regras-do-salao-simulada.mjs`), gravadas em 19/01/2027.
//
//  • Em cada largura, com CADA peça ABERTA: a tela, a aula em cada situação e os diálogos dela, a aula nova, os ajustes, o curso com a troca de
//    turno, o certificado e o aviso, os nomes compridos, a primeira vez, a regra em conferência, o gerente, e os cartões de quem trabalha.
//  • Numa largura: desligada, a tela é a de sempre; uma chave ligada sem a outra; a falha de uma parte não tira a outra (V37); a história de uma
//    aula, do procedimento ao "Tirar"; o que a IA não escreveu; o certificado, que só sobe se for deste curso; o "enviar" e o número; o corpo de
//    cada envio (V100, V158), a versão vista (V141) e a resposta que se perdeu, repetida com a mesma chave (V149).
import { alerta, ate, avisou, botao, chaves, focoEm, igual, painel, semAvisos, sumiu } from './medidas.mjs';
import { fotoDoVisor } from './cozinha.mjs';
import {
  ABA, AJUSTES, AJUSTES_DO_TREINO, AULA, AULAS, AULAS_PARA_MIM, AVISAR, BAIXEI, CENTRO, CURSO, deQuem, DESFAZER_SOM, deu, ENVIAR, ENVIAR_ARQUIVO, envios, ESCREVER, FOTO_NOVA, LEMBRAR, LER_CERTIFICADO,
  MANDAR_AULA, MUDAR_TEXTO, NORTE, NOVA_AULA, O_CURSO, palco, PERGUNTAR, PREPARAR, PROCEDIMENTOS, R, RECADOS_PARA_MIM, RECLAMOU, RESPONDER, SALVAR, SALVAR_TREINO, segurar, servidor, T, TIRAR_AULA, tocar, vezes, VI,
} from './regras-do-salao-simulada.mjs';

const DOS_TREINOS = { caminho: '/docs?aba=treinos', espera: '#treinos-titulo' };
const DO_CURSO = { caminho: '/docs?aba=treinos', espera: '#treinos-curso-titulo' };
const SEM_RESPOSTA = 'A resposta não chegou. Toque de novo: se já tinha gravado, não grava duas vezes.';
const MUDOU = 'Alguém mudou isto enquanto você olhava. Confira como está agora e tente de novo.';
const FALHA = R['falha · de dentro'];
/** O que a falha de dentro diz no corpo, e nunca pode chegar à tela. */
const DE_DENTRO = FALHA.corpo.message;
const AULA_DA_TAXA = 'Os 10% e o balcão';
const [NOVA, PEDIR, REFAZER, NOAR] = ['nova', 'pedir', 'refazer', 'noar'].map((nome) => T[`aula · ${nome}`]);
const COMPRIDA = T['aula · nomes compridos'];
const LOJA_COMPRIDA = COMPRIDA.loja;
const [NOME_1, NOME_2, NOME_3] = COMPRIDA.faltam;
const pessoaDoCurso = (nome) => R['curso · presidente'].pessoas.find((p) => p.nome === nome);
const HOJE = R['noite · hoje'];
const [ANA, GIL] = HOJE.podem;
const CARTAO_DA_AULA = '[data-aula-para-fazer]';
const CARTAO_DOS_RECADOS = '[data-recados-do-salao]';

const daAula = (nome) => ({ status: 200, corpo: T[nome] });
/** As duas chaves ligadas, como a loja que usa tudo. */
const comTudo = (mais = {}) => servidor({ treino: true, ...mais });
/** O curso com nomes compridos: a resposta é a gravada, e só os nomes mudam. */
const cursoComprido = () => {
  const d = structuredClone(R['curso · presidente']);
  const novos = { Caio: NOME_1, Ana: NOME_2, Bia: NOME_3 };
  for (const l of d.lojas) {
    if (l.id !== CENTRO.id) continue;
    l.nome = LOJA_COMPRIDA;
    for (const { troca } of l.descobertas) if (troca) for (const x of [troca.a, troca.b]) x.nome = novos[x.nome] ?? x.nome;
  }
  for (const p of d.pessoas) Object.assign(p, { loja: LOJA_COMPRIDA, nome: novos[p.nome] ?? p.nome });
  return d;
};
const comNomesCompridos = () =>
  comTudo({
    treinos: T['aba · nomes compridos'],
    procedimentos: { [CENTRO.id]: T['procedimentos · nomes compridos'], [NORTE.id]: T['procedimentos · nenhum'] },
    ajustesDoTreino: { [CENTRO.id]: T['ajustes · nomes compridos'], [NORTE.id]: T['ajustes · norte'] },
    curso: cursoComprido(),
  });

export default async function roteiroDosTreinos({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, tirar, conferir, esc, mostra, semOTrecho, foi, mandou } = palco({ nav, base, ok, foto, arquivo: 'treino-da-equipe' });
  const situacao = (main, nome) => main.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: nome });
  const marca = (d, nome) => d.getByRole('checkbox', { name: nome });
  const campo = (d, rotulo) => d.getByLabel(rotulo, { exact: true });
  const desligado = (b) => ate(() => b.isDisabled());
  const ligado = (b) => ate(() => b.isEnabled());
  const linhas = (main, rotulo) => main.getByRole('button', { name: rotulo });
  /** Uma aula aberta pela lista e já lida. O nome da gaveta é o da aula. */
  async function abrirAula({ page, main }, a) {
    await tocar(botao(main, `Abrir: ${a.nome}, ${a.loja}`));
    const g = painel(page, a.nome);
    await g.locator('[data-aula]').waitFor({ timeout: 8000 });
    return g;
  }
  async function abrirANoite({ page, main }) {
    await tocar(botao(main, 'Ver a noite'));
    const g = painel(page, 'O show de hoje');
    await g.locator('#salao-noite').waitFor({ timeout: 8000 });
    return g;
  }

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    let t, page, main, g, d;
    const abrirEm = async (opcoes) => {
      t = await abrir(w, opcoes);
      ({ page, main } = t);
    };

    await parte(async () => {
      // a tela do presidente, com as duas partes
      await abrirEm({ S: comTudo(), ...DOS_TREINOS });
      await mostra(
        main,
        [
          'Aulas de 2 minutos, tiradas do procedimento da sua casa. Chegam no começo do turno, nunca na folga.', 'O que pede você', `${AULA_DA_TAXA}, Loja Centro`, 'A taxa saiu em 5 vendas de balcão nos 30 dias até 19/01.',
          'O procedimento mudou. Quem já fez vê de novo.', 'Falta o procedimento', 'Faltou item em 6 pedidos nos 30 dias até 19/01.', 'O curso que a lei pede', 'Loja Centro: ', 'Caio, Eva, Gil Gerente e mais 2 pessoas',
          'não têm o curso em dia.', 'O de Bia vence em 05/02.', 'Sem ninguém treinado na escala', 'Amanhã, das 17:00 às 23:00, Loja Centro', 'Trocar Ana com Caio resolve', 'Sábado, 23/01, das 18:00 às 23:00, Loja Centro',
          'Quando nasce uma aula', 'São no máximo 2 aulas por pessoa, na semana.', 'As aulas', 'Do procedimento "Fechamento da conta"', 'Quem tem o curso', 'Ainda não fez', 'Começa amanhã', 'Sem certificado', 'Em 17 dias',
          'Venceu há 60 dias', 'A aula de 2 minutos não vale como curso, e o de boas práticas da cozinha é outro.',
        ],
        `${w}: a tela dos treinos`,
      );
      for (const [lista, legenda] of [['aulas', 'As aulas de dois minutos'], ['curso', 'O curso anual de cada pessoa']]) {
        let [cartoes, tabela] = [0, 0];
        const umaForma = await ate(async () => {
          cartoes = await main.locator(`ul[aria-label^="${legenda}"]`).count();
          tabela = await main.locator('table caption', { hasText: legenda }).count();
          return cartoes + tabela === 1;
        }, 3000);
        ok(umaForma && (w >= 640 || cartoes === 1), `${w}: a lista (${lista}) numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
      }
      await conferir(page, `${w}: a tela dos treinos`, page.locator('#treinos-titulo'), 'main');
      await tirar(page, w, 'treinos', w < 700 ? 6800 : 2800);

      // a aula que espera a pessoa, com os quatro diálogos dela
      g = await abrirPainel(page, botao(main, `Ler a aula: ${AULA_DA_TAXA}, Loja Centro`), AULA_DA_TAXA, `${w}: a aula que espera você`, [
        'Loja Centro, 2 minutos', 'Por que agora', 'No balcão a taxa fica desmarcada: quem pega e leva não paga', 'Quem escreveu foi a IA, só com o procedimento da casa. Confira antes de mandar.', 'A pergunta',
        'O cliente pega no balcão e leva. E a taxa?', 'A certa', 'Você vê só quem fez, nunca quem errou.', 'Quem recebe', 'Só dentro do turno.', 'De onde saiu', 'Fechamento da conta', 'Versão de', 'Documento da casa',
      ]);
      await tirar(page, w, 'aula', w < 700 ? 1900 : 1500);
      d = await abrirPainel(page, botao(g, 'Mandar'), 'Mandar a aula', `${w}: mandar a aula`, [
        'Quem recebe', 'Desmarcar todas', 'Sônia Supervisora', 'Mandar também a quem entrar depois na mesma função', 'Chega no Mural e em Tarefas, 5 minutos depois do começo do turno de cada um. Não custa nada.',
      ]);
      await botao(d, 'Desmarcar todas').click();
      ok((await desligado(botao(d, 'Mandar'))) && (await botao(d, 'Marcar todas').count()) === 1, `${w}: sem ninguém marcado, não manda`);
      await tirar(page, w, 'mandar-a-aula', 1100);
      await esc(page, d, g, `${w}: mandar a aula`);
      d = await abrirPainel(page, botao(g, 'Mudar o texto'), 'Mudar o texto', `${w}: mudar o texto`, [
        'O nome da aula', 'Os passos, um por linha', 'A pergunta', 'A resposta certa', 'Uma errada', 'Outra errada', 'O passo que responde a pergunta', 'Se o jeito de fazer mudou, mude também o procedimento',
      ]);
      await tirar(page, w, 'mudar-o-texto', 1200);
      await esc(page, d, g, `${w}: mudar o texto`);
      d = await abrirPainel(page, botao(g, 'Escrever de novo, com o procedimento de agora'), 'Escrever de novo', `${w}: escrever de novo`, ['Eu escrevo outra, com o procedimento de agora. O texto que está aqui se perde.']);
      await esc(page, d, g, `${w}: escrever de novo`);
      d = await abrirPainel(page, botao(g, 'Tirar a aula'), 'Tirar a aula', `${w}: tirar a aula`, ['para de chegar à equipe. Quem já fez continua anotado, e o procedimento não muda.']);
      await esc(page, d, g, `${w}: tirar a aula`);
      await esc(page, g, null, `${w}: a aula que espera você`);

      // a que mudou, a que falta alguém e a que todos fizeram
      g = await abrirPainel(page, botao(main, `Abrir: ${REFAZER.nome}, Loja Centro`), REFAZER.nome, `${w}: a aula do procedimento que mudou`, ['O procedimento mudou', 'Não achei no procedimento: 40 segundos', 'Refazer', 'Mandada em', '19/01, por Gil Gerente']);
      d = await abrirPainel(page, botao(g, 'Mandar de novo'), 'Mandar de novo', `${w}: mandar de novo`, ['A aula diz, e o procedimento não diz:', '40 segundos', 'Li, e é assim que a casa faz', 'já fez a de antes']);
      await tirar(page, w, 'mandar-de-novo', 1100);
      await esc(page, d, g, `${w}: mandar de novo`);
      await esc(page, g, null, `${w}: a aula do procedimento que mudou`);
      g = await abrirPainel(page, botao(main, `Abrir: ${NOAR.nome}, Loja Centro`), NOAR.nome, `${w}: a aula em que falta alguém`, ['Faltam Beto e Nina', 'Toda pessoa nova passa por esta.', 'Amanhã, às 16:05', 'Fez em 19/01', 'Lembrar quem falta']);
      ok(!(await botao(g, 'Mudar o texto').count()), `${w}: a aula que está com a equipe não muda por baixo de quem faz`);
      await esc(page, g, null, `${w}: a aula em que falta alguém`);
      const feita = T['aula · feita'];
      g = await abrirPainel(page, botao(main, `Abrir: ${feita.nome}, Loja Centro`), feita.nome, `${w}: a aula que todos fizeram`, ['Todos fizeram', 'Fez em 19/01']);
      await esc(page, g, null, `${w}: a aula que todos fizeram`);

      // a aula nova e os ajustes das duas portas
      d = await abrirPainel(page, botao(main, 'Nova aula'), 'Nova aula', `${w}: a aula nova`, ['Loja', 'De qual procedimento', 'A aula diz só o que o procedimento diz. Você lê, muda se quiser, e só então ela vai à equipe.']);
      ok(((await campo(d, 'De qual procedimento').textContent()) ?? '').includes('Montagem dos lanches (já tem aula)'), `${w}: o procedimento que já tem aula diz isso`);
      await tirar(page, w, 'nova-aula');
      await esc(page, d, null, `${w}: a aula nova`);
      g = await abrirPainel(page, botao(main, 'Ajustes'), 'Ajustes', `${w}: os ajustes`, [
        'Os treinos', 'Aulas por pessoa, na semana', 'Propor aula por erro repetido', 'No Mural e em Tarefas', 'Mandar fora do turno', 'Nunca', 'Ver quem errou a pergunta', 'Só a própria pessoa', 'O curso que a lei pede',
        'Avisar antes de vencer', 'Conferir a escala', 'Mandar o resumo',
      ]);
      await tirar(page, w, 'ajustes', w < 700 ? 2700 : 2000);
      await esc(page, g, null, `${w}: os ajustes`);
      await fim(t, `${w}, os treinos`);
    });

    await parte(async () => {
      // o curso: a troca, o certificado, a pessoa e o aviso
      await abrirEm({ S: comTudo(), ...DOS_TREINOS });
      d = await abrirPainel(page, botao(main, 'Ver a troca: Amanhã, das 17:00 às 23:00, Loja Centro'), 'Trocar dois turnos', `${w}: a troca de turno`, [
        'Amanhã, das 17:00 às 23:00', 'Está das 11:00 às 17:00. Passa para 17:00 às 23:00', 'Está das 17:00 às 23:00. Passa para 11:00 às 17:00', 'É só uma sugestão: nada mudou na escala.',
      ]);
      ok((await d.getByRole('link', { name: 'Abrir Escalas', exact: true }).getAttribute('href')) === '/escala', `${w}: a troca só leva a Escalas`);
      await tirar(page, w, 'troca');
      await esc(page, d, null, `${w}: a troca de turno`);
      d = await abrirPainel(page, botao(main, 'Guardar um certificado'), 'Guardar um certificado', `${w}: de quem é o certificado`, ['De quem', 'O certificado vale por um ano. Eu aviso antes de vencer.']);
      ok(await desligado(botao(d, 'Continuar')), `${w}: sem a pessoa, não continua`);
      await campo(d, 'De quem').selectOption(`${CENTRO.id}:${pessoaDoCurso('Caio').id}`);
      await botao(d, 'Continuar').click();
      await d.locator('[data-curso-da-pessoa]').waitFor({ timeout: 8000 });
      await mostra(d, ['Caio', 'Fotografar o certificado', 'O dia que está no certificado', 'A foto propõe o dia, e você confere. Exame, atestado e laudo não entram aqui.', 'a aula de 2 minutos não conta como curso'], `${w}: guardar o certificado`);
      await conferir(page, `${w}: guardar o certificado`, d);
      await tirar(page, w, 'certificado');
      await esc(page, d, null, `${w}: guardar o certificado`);
      d = await abrirPainel(page, botao(main, 'Ver: Bia, Loja Centro'), 'O curso', `${w}: o curso de uma pessoa`, ['Bia', 'Fez em', '05/02/2026', 'Vale até', '05/02/2027', 'Sem a foto', 'Desfazer esta anotação']);
      await esc(page, d, null, `${w}: o curso de uma pessoa`);
      d = await abrirPainel(page, botao(main, 'Avisar: Eva, Loja Centro'), 'Avisar Eva', `${w}: avisar uma pessoa`, ['Pode mudar antes de mandar', 'Chega em Tarefas, no começo do turno. O curso conta como trabalho: combine dentro do horário.']);
      ok((await campo(d, 'Pode mudar antes de mandar').inputValue()) === pessoaDoCurso('Eva').aviso, `${w}: o recado já vem escrito`);
      await tirar(page, w, 'avisar');
      await esc(page, d, null, `${w}: avisar uma pessoa`);
      await fim(t, `${w}, o curso`);
    });

    await parte(async () => {
      // os nomes compridos
      await abrirEm({ S: comNomesCompridos(), ...DOS_TREINOS });
      await mostra(main, [LOJA_COMPRIDA, COMPRIDA.nome, COMPRIDA.procedimento, NOME_1], `${w}: a tela com nomes compridos`);
      await conferir(page, `${w}: a tela com nomes compridos`, page.locator('#treinos-titulo'), 'main');
      await tirar(page, w, 'compridos', w < 700 ? 7400 : 2800);
      g = await abrirPainel(page, botao(main, `Abrir: ${COMPRIDA.nome}, ${LOJA_COMPRIDA}`), COMPRIDA.nome, `${w}: a aula com nomes compridos`, [COMPRIDA.texto.pergunta, NOME_3, 'Atendimento de salão, varanda e recepção']);
      await tirar(page, w, 'aula-comprida', w < 700 ? 2300 : 1700);
      await esc(page, g, null, `${w}: a aula com nomes compridos`);
      d = await abrirPainel(page, linhas(main, /^Ver a troca: /).first(), 'Trocar dois turnos', `${w}: a troca com nomes compridos`, [NOME_1, NOME_2]);
      await esc(page, d, null, `${w}: a troca com nomes compridos`);
      d = await abrirPainel(page, botao(main, `Avisar: ${NOME_1}, ${LOJA_COMPRIDA}`), `Avisar ${NOME_1}`, `${w}: avisar quem tem nome comprido`);
      await esc(page, d, null, `${w}: avisar quem tem nome comprido`);
      d = await abrirPainel(page, botao(main, 'Nova aula'), 'Nova aula', `${w}: a aula nova da loja comprida`);
      await esc(page, d, null, `${w}: a aula nova da loja comprida`);
      g = await abrirPainel(page, botao(main, 'Ajustes'), 'Ajustes', `${w}: os ajustes da loja comprida`);
      await esc(page, g, null, `${w}: os ajustes da loja comprida`);
      await fim(t, `${w}, os nomes compridos`);
    });

    await parte(async () => {
      // a primeira vez, a regra em conferência, o procedimento fora do ar e o gerente
      await abrirEm({ S: comTudo({ treinos: T['aba · primeira vez'], curso: R['curso · ninguém fez'], procedimentos: { [CENTRO.id]: T['procedimentos · nenhum'] } }), ...DOS_TREINOS });
      await mostra(main, ['Nenhuma aula ainda', 'A aula sai de um procedimento da casa.', 'Nenhuma aula espera você agora.', 'Gil Gerente e Sônia Supervisora'], `${w}: a primeira vez`);
      await conferir(page, `${w}: a primeira vez`, page.locator('#treinos-titulo'), 'main');
      await tirar(page, w, 'primeira-vez', w < 700 ? 2600 : 1500);
      d = await abrirPainel(page, botao(main, 'Nova aula').first(), 'Nova aula', `${w}: a loja sem procedimento`, ['Nenhum procedimento publicado nesta loja. Escreva o primeiro em', 'e a aula sai dele.']);
      ok(await desligado(botao(d, 'Continuar')), `${w}: sem procedimento, o Regem não inventa a aula`);
      await esc(page, d, null, `${w}: a loja sem procedimento`);
      await fim(t, `${w}, a primeira vez`);

      await abrirEm({ S: comTudo({ curso: R['curso · a DMS está conferindo'], aulas: { [REFAZER.id]: T['aula · saiu do ar'] } }), ...DOS_TREINOS });
      await mostra(main, ['Loja Centro: a DMS está conferindo a regra deste curso. Por enquanto, ele não conta como falta.', 'A DMS está conferindo'], `${w}: a regra em conferência`);
      await semOTrecho(main, 'não têm o curso em dia', `${w}: em conferência, ninguém está em falta`);
      await conferir(page, `${w}: a regra em conferência`, page.locator('#treinos-curso-titulo'), 'main');
      g = await abrirPainel(page, botao(main, `Abrir: ${REFAZER.nome}, Loja Centro`), REFAZER.nome, `${w}: o procedimento que saiu do ar`, ['O procedimento saiu do ar', 'A aula não chega a ninguém. Publique o procedimento de novo, ou tire a aula.']);
      ok(!(await botao(g, 'Lembrar quem falta').count()), `${w}: sem o procedimento, ninguém é lembrado`);
      await esc(page, g, null, `${w}: o procedimento que saiu do ar`);
      await fim(t, `${w}, em conferência`);

      await abrirEm({ S: comTudo({ quem: 'gerente', treinos: T['aba · gerente'], curso: R['curso · gerente'], ajustes: { [CENTRO.id]: R['ajustes · gerente'] }, ajustesDoTreino: { [CENTRO.id]: T['ajustes · gerente'] } }), ...DOS_TREINOS });
      await mostra(main, [AULA_DA_TAXA, 'Quem tem o curso', 'Amanhã, das 17:00 às 23:00'], `${w}: a loja do gerente`);
      await semOTrecho(main, 'Loja Norte', `${w}: o gerente não vê a outra loja`);
      await conferir(page, `${w}: a loja do gerente`, page.locator('#treinos-titulo'), 'main');
      g = await abrirPainel(page, botao(main, 'Ajustes'), 'Ajustes', `${w}: os ajustes para o gerente`, ['Estes ajustes são do presidente.', 'Salão e treinos']);
      ok(await g.locator('#salao-ajustes-porSemana').isDisabled(), `${w}: o gerente só vê os ajustes`);
      await esc(page, g, null, `${w}: os ajustes para o gerente`);
      await fim(t, `${w}, o gerente`);
    });

    await parte(async () => {
      // quem trabalha: a aula e os recados, em Tarefas e no Mural
      const daEquipe = (mais = {}) => comTudo({ quem: 'equipe', aulasParaMim: T['para mim · duas aulas'], recados: R['para mim · três recados'], ...mais });
      await abrirEm({ S: daEquipe(), caminho: '/meu-dia', espera: CARTAO_DA_AULA });
      const aula = page.locator(CARTAO_DA_AULA);
      const recados = page.locator(CARTAO_DOS_RECADOS);
      await mostra(aula, ['Uma aula de 2 minutos, para você', 'Montar o lanche de duas carnes', AULA_DA_TAXA, 'Loja Centro. Leia e responda uma pergunta.'], `${w}: a aula em Tarefas`);
      await mostra(recados, ['Um recado para você', 'Cobranças para conferir', 'Loja Centro, de Paula Presidente', 'Uma pergunta para você', 'A lista da noite de show', 'Cabem até 120 pessoas.'], `${w}: os recados em Tarefas`);
      await conferir(page, `${w}: os cartões em Tarefas`, aula, 'main');
      await tirar(page, w, 'tarefas', w < 700 ? 2600 : 1500);
      d = await abrirPainel(page, botao(aula, 'Fazer a aula: Montar o lanche de duas carnes'), 'Montar o lanche de duas carnes', `${w}: fazer a aula`, ['Pão na chapa, corte para baixo, por 40 segundos', 'Quando entra o queijo?', 'Na hora de montar', 'Depois', 'Responder']);
      ok(await desligado(botao(d, 'Responder')), `${w}: sem escolher, não responde`);
      await tirar(page, w, 'fazer-a-aula');
      await esc(page, d, aula, `${w}: fazer a aula`);
      await fim(t, `${w}, em Tarefas`);

      await abrirEm({ S: daEquipe({ aulasParaMim: T['para mim · nomes compridos'] }), caminho: '/mural', espera: CARTAO_DA_AULA });
      await mostra(page.locator(CARTAO_DA_AULA), [COMPRIDA.nome, LOJA_COMPRIDA], `${w}: a aula no Mural`);
      ok(!(await page.locator(CARTAO_DOS_RECADOS).count()), `${w}: no Mural, só a aula`);
      await conferir(page, `${w}: a aula no Mural`, page.locator(CARTAO_DA_AULA), CARTAO_DA_AULA);
      d = await abrirPainel(page, linhas(page.locator(CARTAO_DA_AULA), /^Fazer a aula: /), COMPRIDA.nome, `${w}: a aula de nome comprido`, [COMPRIDA.texto.pergunta, ...COMPRIDA.texto.erradas]);
      await tirar(page, w, 'fazer-a-comprida');
      await esc(page, d, null, `${w}: a aula de nome comprido`);
      await fim(t, `${w}, no Mural`);
    });

    await parte(async () => {
      // no Salão: a lista da noite, o som e as cobranças
      await abrirEm({ S: comTudo({ aba: R['aba · o vizinho reclamou'], proximas: { [PREPARAR]: [deu('recado · a lista')] } }) });
      await mostra(main, ['Se o vizinho reclamar do som', 'Terça, 19/01, às 10:40, a segunda vez em 30 dias', 'Ainda não anotaram que baixou', 'Anotou: Paula Presidente', 'Anote a hora e baixe o som.'], `${w}: o som na tela do Salão`);
      await conferir(page, `${w}: o som na tela do Salão`, page.locator('#salao-titulo'), 'main');
      await tirar(page, w, 'som', w < 700 ? 6800 : 2600);
      d = await abrirPainel(page, botao(main, 'O vizinho reclamou'), 'O vizinho reclamou do som', `${w}: anotar a reclamação`, ['A que horas', 'Em branco, vale a hora de agora.', 'Nada sobre quem reclamou.']);
      await tirar(page, w, 'reclamou');
      await esc(page, d, null, `${w}: anotar a reclamação`);
      g = await abrirPainel(page, botao(main, 'Ver a noite'), 'O show de hoje', `${w}: a noite de hoje`, [
        'A lista da noite', 'Ninguém recebeu ainda', 'O combinado da loja é baixar às 22:00. Se o vizinho continua reclamando, baixe mais cedo: muda em Ajustes.',
      ]);
      d = await abrirPainel(page, botao(g, 'Mandar a lista: da noite'), 'Mandar a lista', `${w}: mandar a lista`, ['Para quem', 'Escolha a pessoa, e o texto aparece aqui para você ler antes de mandar.']);
      await campo(d, 'Para quem').selectOption(ANA.id);
      await mostra(d, ['Show na Loja Centro: hoje, das 20:00 às 23:00.', 'As saídas ficam livres e destrancadas enquanto houver cliente.', 'Para mandar, digite enviar 1', 'Ana lê em Tarefas, no Regem. Não custa nada.'], `${w}: a lista escrita`);
      ok(await desligado(botao(d, 'Mandar')), `${w}: sem o "enviar" e o número, não manda`);
      await conferir(page, `${w}: a lista escrita`, d.locator('[data-recado]'));
      await tirar(page, w, 'lista-da-noite', 1200);
      await esc(page, d, g, `${w}: a lista escrita`);
      await esc(page, g, null, `${w}: a noite de hoje`);
      await fim(t, `${w}, a noite de hoje`);

      await abrirEm({ S: comTudo({ cobrancas: R['cobranças · uma multa'], proximas: { [PREPARAR]: [deu('recado · as cobranças')] } }), caminho: '/docs?aba=salao&parte=cobrancas', espera: '#salao-cobrancas-titulo' });
      await mostra(main, ['Mandar a quem resolve', '1 caso, sem os valores.'], `${w}: mandar as cobranças a quem resolve`);
      await conferir(page, `${w}: mandar as cobranças a quem resolve`, page.locator('#salao-cobrancas-titulo'), 'main');
      d = await abrirPainel(page, botao(main, 'Mandar: a lista das cobranças, Loja Centro'), 'Mandar a lista, Loja Centro', `${w}: a lista das cobranças`);
      await campo(d, 'Para quem').selectOption(ANA.id);
      await mostra(d, ['Para conferir na Loja Centro: uma cobrança dos últimos 30 dias.', 'Para mandar, digite enviar 3'], `${w}: a lista das cobranças escrita`);
      ok(!/R\$/.test((await d.locator('[data-recado]').textContent()) ?? ''), `${w}: o recado das cobranças vai sem valor`);
      await conferir(page, `${w}: a lista das cobranças escrita`, d.locator('[data-recado]'));
      await esc(page, d, null, `${w}: a lista das cobranças`);
      const nome = 'Multa por comanda perdida';
      g = await abrirPainel(page, botao(main, `Abrir: ${nome}, Loja Centro`), nome, `${w}: a cobrança com a pergunta`, ['Quem sabe o que aconteceu', 'Ninguém foi perguntado', 'A pergunta chega em Tarefas, e a resposta é com você.', 'Para não repetir']);
      ok((await g.getByRole('link', { name: 'Ver as aulas', exact: true }).getAttribute('href')) === `/docs?aba=treinos&loja=${CENTRO.id}`, `${w}: a cobrança leva às aulas da loja dela`);
      d = await abrirPainel(page, botao(g, `Perguntar: ${nome}`), 'Perguntar a quem sabe', `${w}: perguntar a quem sabe`, ['Para quem', 'Pode mudar antes de mandar', 'ela não fica guardada aqui']);
      await tirar(page, w, 'perguntar');
      await esc(page, d, g, `${w}: perguntar a quem sabe`);
      await esc(page, g, null, `${w}: a cobrança com a pergunta`);
      await fim(t, `${w}, as cobranças`);
    });
  }

  // ───────────────────────────────────────────── numa largura: a porta ─────────────
  let t, page, main, S, g, d;
  const abrirEm = async (S0, opcoes = DOS_TREINOS) => {
    t = await abrir(1280, { S: S0, ...opcoes });
    ({ page, main, S } = t);
  };

  await parte(async () => {
    // desligadas, tudo é como sempre
    await abrirEm(servidor({ ligado: false }), { caminho: '/docs?aba=treinos', espera: '[aria-label="Partes de Checklist & registros"]' });
    await mostra(main, ['Checklists e documentos', 'Cozinha'], 'desligadas: as partes de sempre');
    ok(!(await botao(main, 'Treinos').count()) && !vezes(S, AULAS) && !vezes(S, O_CURSO), 'desligadas: nem a aba, nem o pedido');
    await fim(t, 'desligadas');

    // só as aulas, e depois só o curso
    await abrirEm(servidor({ ligado: false, treino: true }));
    await mostra(main, [AULA_DA_TAXA, 'Quando nasce uma aula'], 'só as aulas: a parte delas');
    ok(!vezes(S, O_CURSO) && !(await page.locator('#treinos-curso-titulo').count()), 'só as aulas: o curso nem é pedido');
    await botao(main, 'Ajustes').click();
    g = painel(page, 'Ajustes');
    await mostra(g, ['Os treinos'], 'só as aulas: os ajustes delas');
    await semOTrecho(g, 'As placas', 'só as aulas: sem os ajustes do salão');
    ok(!vezes(S, AJUSTES) && vezes(S, AJUSTES_DO_TREINO) === 1, 'só as aulas: uma porta só');
    await fim(t, 'só as aulas');

    await abrirEm(servidor(), DO_CURSO);
    await mostra(main, ['O curso que a lei pede, com o certificado de cada pessoa da equipe.', 'Quem tem o curso'], 'só o curso: a parte dele');
    ok(!vezes(S, AULAS) && !(await botao(main, 'Nova aula').count()) && !(await page.locator('#treinos-titulo').count()), 'só o curso: as aulas nem são pedidas');
    await fim(t, 'só o curso');

    // a falha de uma parte não tira a outra, e não mostra a frase de dentro
    await abrirEm(comTudo({ proximas: { [AULAS]: [FALHA] } }), DO_CURSO);
    await mostra(main, ['Não consegui abrir as aulas agora. As que já foram mandadas continuam chegando.', 'Quem tem o curso'], 'as aulas que não abriram são ditas, com o curso na tela');
    await semOTrecho(main, DE_DENTRO, 'as aulas: sem a frase de dentro');
    await botao(main, 'Tentar de novo').click();
    await main.locator('#treinos-titulo').waitFor();
    await fim(t, 'as aulas que não abriram');
    await abrirEm(comTudo({ proximas: { [O_CURSO]: [FALHA] } }));
    await mostra(main, ['Não consegui abrir o curso agora. Os certificados estão guardados.', 'As aulas'], 'o curso que não abriu é dito, com as aulas na tela');
    await semOTrecho(main, DE_DENTRO, 'o curso: sem a frase de dentro');
    await botao(main, 'Tentar de novo').click();
    await main.locator('#treinos-curso-titulo').waitFor();
    S.proximas[AULA] = [FALHA];
    await tocar(botao(main, `Abrir: ${NOAR.nome}, Loja Centro`));
    g = painel(page, NOAR.nome);
    await mostra(g, ['Não consegui abrir esta aula agora. Ela está guardada.'], 'a aula que não abriu é dita');
    await semOTrecho(g, DE_DENTRO, 'a gaveta: sem a frase de dentro');
    await botao(g, 'Tentar de novo').click();
    await mostra(g, ['Faltam Beto e Nina'], 'e tenta de novo na própria gaveta');
    await fim(t, 'o curso que não abriu');
  });

  await parte(async () => {
    // a busca, as situações e a loja, nas duas listas
    const TODAS = T['aba · presidente'].aulas.length;
    const PESSOAS = R['curso · presidente'].pessoas.length;
    await abrirEm(comTudo());
    const aulas = linhas(main, /^Abrir: /);
    const pessoas = linhas(main, /^Ver: /);
    ok(await ate(async () => (await aulas.count()) === TODAS && (await pessoas.count()) === PESSOAS), 'todas as aulas e todas as pessoas');
    await main.locator('#treinos-busca').fill('balcao');
    ok(await ate(async () => (await aulas.count()) === 1), 'a busca acha a aula sem olhar o acento');
    await main.locator('#treinos-busca').fill('zzz');
    await mostra(main, ['Nenhuma aula com esse filtro'], 'a busca que não achou diz');
    await botao(main, 'Limpar filtros').click();
    ok(await ate(async () => (await aulas.count()) === TODAS), 'limpar mostra todas as aulas');
    await situacao(main, /^Falta alguém/).click();
    ok(await ate(async () => (await aulas.count()) === T['aba · presidente'].aulas.filter((a) => a.situacao === 'noar').length), 'a situação filtra as aulas');
    await main.locator('#treinos-loja').selectOption(NORTE.id);
    await mostra(main, ['Nenhuma aula com esse filtro'], 'a loja também filtra');
    await main.locator('#treinos-curso-busca').fill('sonia');
    ok(await ate(async () => (await pessoas.count()) === 1), 'a busca acha a pessoa sem olhar o acento');
    await main.locator('#treinos-curso-busca').fill('');
    await situacao(main, /^Venceu/).click();
    ok(await ate(async () => (await pessoas.count()) === 1), 'a situação filtra as pessoas');
    ok(!(await main.locator('#treinos-curso-loja').count()), 'uma loja só pede o curso: não há loja a escolher');
    // só quem está sem o curso, ou perto de vencer, recebe o aviso
    await situacao(main, /^Todos(?! fizeram)/).click();
    ok(!(await botao(main, 'Avisar: Ana, Loja Centro').count()) && (await botao(main, 'Avisar: Bia, Loja Centro').count()) === 1, 'quem está em dia não é avisado');
    await fim(t, 'os filtros');
  });

  await parte(async () => {
    // a história de uma aula: do procedimento da casa até sair da lista
    await abrirEm(comTudo({ procedimentos: { [CENTRO.id]: T['procedimentos · da casa'], [NORTE.id]: T['procedimentos · nenhum'] } }));
    await botao(main, 'Nova aula').click();
    d = painel(page, 'Nova aula');
    await campo(d, 'Loja').selectOption(NORTE.id);
    await mostra(d, ['Nenhum procedimento publicado nesta loja.'], 'a loja sem procedimento diz o que falta');
    await campo(d, 'Loja').selectOption(CENTRO.id);
    await campo(d, 'De qual procedimento').selectOption({ label: 'Montagem dos lanches' });
    S.proximas[NOVA_AULA] = ['queda', daAula('aula · nova')];
    const DA_NOVA = { lojaId: CENTRO.id, origem: 'guia', procedimentoId: T['procedimentos · da casa'].procedimentos.find((p) => p.origem === 'guia').id };
    await botao(d, 'Continuar').click();
    await mostra(d, [SEM_RESPOSTA], 'a resposta que se perdeu é dita');
    const chave = await mandou(() => envios(S, NOVA_AULA), DA_NOVA, 'a aula nova leva a loja e o procedimento');
    await botao(d, 'Continuar').click();
    ok((await mandou(() => envios(S, NOVA_AULA), DA_NOVA, 'a nova tentativa é a mesma', 2)) === chave, 'com a mesma chave');
    g = painel(page, NOVA.nome);
    await mostra(g, ['Ainda sem texto. Eu escrevo só com o que está no procedimento, e você lê antes de mandar.', 'Escrever eu mesmo', 'Escrever a aula'], 'a aula nasce sem texto');
    ok(!(await botao(g, 'Mandar').count()), 'e sem texto não se manda');

    // a IA escreve, e a pessoa lê
    const soltar = segurar(S, ESCREVER);
    S.proximas[ESCREVER] = [daAula('aula · escrita')];
    S.depois[ESCREVER] = [{ aulas: { [NOVA.id]: T['aula · escrita'] } }];
    await botao(g, 'Escrever a aula').click();
    await mostra(g, ['Estou escrevendo a aula com o texto do procedimento. Leva até um minuto.', 'Escrevendo…'], 'enquanto escreve, a tela diz');
    ok(await desligado(botao(g, 'Escrever eu mesmo')), 'e não deixa mexer');
    soltar();
    ok(await avisou(page, 'Escrita. Leia antes de mandar.'), 'escrita: pede para ler');
    await foi(() => envios(S, ESCREVER), [{ lojaId: CENTRO.id, versao: 1 }], 'escrever leva a loja e a versão vista');
    const ESCRITA = T['aula · escrita'];
    g = painel(page, ESCRITA.nome);
    await mostra(g, ['Vire a carne uma vez só. O queijo entra logo depois', 'Quem escreveu foi a IA', 'A certa'], 'o texto inteiro na gaveta');
    await semAvisos(page);

    // a pessoa muda o texto com o que o procedimento não diz: a tela mostra, e só manda se ela disser que leu
    await botao(g, 'Mudar o texto').click();
    d = painel(page, 'Mudar o texto');
    const passos = [ESCRITA.texto.passos[0].replace('40', '50'), ...ESCRITA.texto.passos.slice(1)];
    const guardar = botao(d, 'Guardar');
    for (const [rotulo, valor, frase, volta] of [
      ['O nome da aula', '', 'Dê um nome à aula.', ESCRITA.texto.nome],
      ['Os passos, um por linha', ['1', '2', '3', '4', '5', '6'].join('\n'), 'São no máximo 5 passos: a aula tem 2 minutos.', passos.join('\n')],
      ['Uma errada', 'depois de virar a carne', 'As três respostas precisam ser diferentes.', ESCRITA.texto.erradas[0]],
    ]) {
      await campo(d, rotulo).fill(valor);
      await mostra(d, [frase], `falta na aula: ${frase}`);
      ok(await desligado(guardar), 'e não deixa guardar');
      await campo(d, rotulo).fill(volta);
    }
    S.proximas[MUDAR_TEXTO] = [daAula('aula · com o que o procedimento não diz'), daAula('aula · com o texto mudado')];
    S.depois[MUDAR_TEXTO] = [{ aulas: { [NOVA.id]: T['aula · com o que o procedimento não diz'] } }, { aulas: { [NOVA.id]: T['aula · com o texto mudado'] } }];
    await guardar.click();
    ok((await avisou(page, 'Guardado.')) && (await sumiu(d)), 'o texto guardado');
    const DO_TEXTO = { lojaId: CENTRO.id, versao: 2, ...ESCRITA.texto, passos };
    await foi(() => envios(S, MUDAR_TEXTO), [DO_TEXTO], 'o texto vai inteiro, com a versão vista');
    await mostra(g, ['Não achei no procedimento: 50 segundos'], 'o que o procedimento não diz aparece');
    await semAvisos(page);
    await botao(g, 'Mandar').click();
    d = painel(page, 'Mandar a aula');
    ok(await desligado(botao(d, 'Mandar')), 'sem dizer que leu, não manda');
    await marca(d, /^Li, e é assim/).check();
    ok(await ligado(botao(d, 'Mandar')), 'dito que leu, já manda');
    S.proximas[MANDAR_AULA] = [T['recusa · fora do procedimento']];
    await botao(d, 'Mandar').click();
    ok((await avisou(page, 'A aula diz o que o procedimento não diz. Confira antes de mandar.')) && (await sumiu(d)), 'o servidor confere de novo, e a recusa é dita');
    ok(envios(S, MANDAR_AULA).at(-1)?.mesmoAssim === true, 'o "li" vai junto');
    await semAvisos(page);
    await botao(g, 'Mudar o texto').click();
    d = painel(page, 'Mudar o texto');
    await campo(d, 'Os passos, um por linha').fill(ESCRITA.texto.passos.join('\n'));
    await guardar.click();
    ok(await sumiu(d), 'o texto volta ao do procedimento');
    await foi(() => envios(S, MUDAR_TEXTO).at(-1), { ...DO_TEXTO, versao: 3, passos: ESCRITA.texto.passos }, 'com a versão nova');
    await semOTrecho(g, 'Não achei no procedimento', 'e nada mais sobra');
    await semAvisos(page);

    // mandar a quem a pessoa escolheu
    await botao(g, 'Mandar').click();
    d = painel(page, 'Mandar a aula');
    ok((await marca(d, /^Beto/).isChecked()) && !(await marca(d, /^Ana/).isChecked()), 'já vem marcado quem é da função do procedimento');
    await marca(d, /^Beto/).uncheck();
    const recebem = T['aula · mandada'].quem.map((q) => q.id);
    const DO_ENVIO = { lojaId: CENTRO.id, versao: 4, marca: ESCRITA.deOndeSaiu.marca, pessoas: recebem, novos: true };
    S.envios.length = 0;
    S.proximas[MANDAR_AULA] = ['queda', daAula('aula · mandada')];
    S.depois[MANDAR_AULA] = [{ aulas: { [NOVA.id]: T['aula · mandada'] }, treinos: T['aba · depois de mandar'] }];
    await botao(d, 'Mandar').click();
    await mostra(d, [SEM_RESPOSTA], 'a resposta do envio que se perdeu é dita');
    await botao(d, 'Mandar').click();
    ok((await avisou(page, 'Mandada. Eu conto quem fez.')) && (await sumiu(d)), 'mandada');
    await foi(() => envios(S, MANDAR_AULA), [DO_ENVIO, DO_ENVIO], 'quem recebe, a versão e a marca do procedimento, duas vezes iguais');
    await mostra(g, ['Faltam Duda e Nina', 'Neste turno, desde as 10:05', 'Hoje, às 16:05'], 'e a gaveta conta quem falta');
    await semAvisos(page);

    // lembrar e tirar
    S.proximas[LEMBRAR] = [daAula('aula · lembrada')];
    await botao(g, 'Lembrar quem falta').click();
    ok(await avisou(page, 'Certo. Ela é a primeira do próximo turno de quem falta.'), 'lembrada, e só no turno');
    await foi(() => envios(S, LEMBRAR), [{ lojaId: CENTRO.id }], 'lembrar leva só a loja');
    await semAvisos(page);
    await botao(g, 'Tirar a aula').click();
    d = painel(page, 'Tirar a aula');
    S.proximas[TIRAR_AULA] = [daAula('aula · tirada')];
    await botao(d, 'Tirar').click();
    ok((await avisou(page, 'A aula saiu da lista.')) && (await sumiu(g)), 'tirada, a gaveta fecha');
    await foi(() => envios(S, TIRAR_AULA), [{ lojaId: CENTRO.id, versao: 5 }], 'tirar leva a versão vista');
    ok(deQuem(S, TIRAR_AULA) === NOVA.id && (await focoEm(page, 'treinos-titulo')), 'é a aula certa, e o cursor volta à lista');
    await fim(t, 'a história de uma aula');
  });

  await parte(async () => {
    // a que já existe, a IA que não escreveu e o que mudou no meio
    await abrirEm(comTudo());
    await botao(main, 'Nova aula').click();
    d = painel(page, 'Nova aula');
    await campo(d, 'De qual procedimento').selectOption({ label: 'Montagem dos lanches (já tem aula)' });
    await botao(d, 'Abrir a que existe').click();
    g = painel(page, NOVA.nome);
    await mostra(g, ['Ainda sem texto.'], 'o procedimento que já tem aula abre a dela');
    ok(!envios(S, NOVA_AULA).length, 'sem criar outra');
    for (const [nome, frase] of [
      ['recusa · a IA não escreveu', 'Não consegui tirar uma aula deste procedimento agora. Escreva você mesmo, ou tente de novo daqui a pouco.'],
      ['recusa · a empresa sem IA', 'A empresa ainda não tem IA ligada. Escreva a aula você mesmo.'],
    ]) {
      S.proximas[ESCREVER] = [T[nome]];
      await botao(g, 'Escrever a aula').click();
      await mostra(g, [frase], `${nome}: a tela diz, e a aula espera`);
    }
    ok(await ligado(botao(g, 'Escrever eu mesmo')), 'e a pessoa escreve ela mesma');
    // outra pessoa pediu o texto noutro aparelho: a gaveta olha de novo sozinha
    await botao(g, 'Fechar').last().click();
    S.aulas[PEDIR.id] = { ...PEDIR, escrevendo: true };
    g = await abrirAula(t, PEDIR);
    await mostra(g, ['Estou escrevendo a aula com o texto do procedimento.'], 'escrita noutro aparelho: a tela diz');
    delete S.aulas[PEDIR.id];
    ok(await ate(() => botao(g, 'Mandar').isEnabled(), 10_000), 'e volta sozinha quando termina');
    // alguém mudou no meio
    await botao(g, 'Mandar').click();
    d = painel(page, 'Mandar a aula');
    const antes = vezes(S, AULA);
    S.proximas[MANDAR_AULA] = [T['recusa · a aula mudou no meio']];
    await botao(d, 'Mandar').click();
    ok((await avisou(page, MUDOU)) && (await sumiu(d)) && (await ate(() => vezes(S, AULA) > antes)), 'mudou no meio: diz, fecha o diálogo e relê');
    await semAvisos(page);
    await botao(g, 'Fechar').last().click();
    // a do procedimento que mudou: o texto diz 40 segundos, e o procedimento não
    g = await abrirAula(t, REFAZER);
    await botao(g, 'Mandar de novo').click();
    d = painel(page, 'Mandar de novo');
    await marca(d, /^Li, e é assim/).check();
    await marca(d, /^Mandar também/).uncheck();
    S.proximas[MANDAR_AULA] = [daAula('aula · noar')];
    await botao(d, 'Mandar').click();
    await sumiu(d);
    await foi(
      () => envios(S, MANDAR_AULA).at(-1),
      { lojaId: CENTRO.id, versao: REFAZER.versao, marca: REFAZER.deOndeSaiu.marca, pessoas: REFAZER.equipe.filter((p) => p.recebe).map((p) => p.id), novos: false, mesmoAssim: true },
      'mandar de novo leva o "li" e quem recebe',
    );
    await fim(t, 'as recusas da aula');

    // outra pessoa criou a mesma aula um instante antes
    await abrirEm(comTudo({ procedimentos: { [CENTRO.id]: T['procedimentos · da casa'] }, proximas: { [NOVA_AULA]: [T['recusa · já tem aula']] } }));
    await botao(main, 'Nova aula').click();
    d = painel(page, 'Nova aula');
    await campo(d, 'De qual procedimento').selectOption({ label: 'Montagem dos lanches' });
    await botao(d, 'Continuar').click();
    await mostra(painel(page, NOVA.nome), ['Ainda sem texto.'], 'criada por outra pessoa: abre a dela');
    ok(S.pedidos.some((p) => p.startsWith(`${PROCEDIMENTOS}?lojaId=${CENTRO.id}`)), 'os procedimentos são os da loja escolhida');
    await fim(t, 'a mesma aula duas vezes');
  });

  await parte(async () => {
    // o certificado: a foto é lida antes, e só sobe a que é deste curso
    await abrirEm(comTudo());
    const caio = pessoaDoCurso('Caio');
    await tocar(botao(main, 'Ver: Caio, Loja Centro'));
    d = painel(page, 'O curso');
    await d.locator('[data-curso-da-pessoa]').waitFor({ timeout: 8000 });
    const guardar = botao(d, 'Guardar');
    const arquivo = d.locator('input[type="file"]');
    for (const [nome, frase] of [
      ['leitura · papel de saúde', 'Papel de saúde não entra no Regem: a leitura parou aí, e a foto não vai ser guardada.'],
      ['leitura · outro curso', 'O da cozinha, o da máquina e o da moto não valem no lugar deste.'],
      ['leitura · outra coisa', 'Isto não parece o certificado de um curso.'],
    ]) {
      S.proximas[LER_CERTIFICADO] = [deu(nome)];
      await arquivo.setInputFiles(fotoDoVisor());
      await mostra(d, [frase], `${nome}: a tela diz`);
      ok(!vezes(S, ENVIAR_ARQUIVO) && (await desligado(guardar)), `${nome}: a foto não sobe, e nada se guarda`);
    }
    ok(envios(S, LER_CERTIFICADO).every((c) => chaves(c) === 'file,lojaId'), 'a leitura leva a foto e a loja');
    // a leitura fora do ar não impede: a foto sobe, e o dia a pessoa escreve
    S.proximas[LER_CERTIFICADO] = [FALHA];
    await arquivo.setInputFiles(fotoDoVisor());
    await mostra(d, ['A foto chegou. Escreva o dia que está nela.'], 'a leitura fora do ar: a foto vale, e o dia se escreve');
    await semOTrecho(d, DE_DENTRO, 'sem a frase de dentro');
    ok((await desligado(guardar)) && vezes(S, ENVIAR_ARQUIVO) === 1, 'sem o dia, não guarda');
    S.proximas[LER_CERTIFICADO] = [deu('leitura · sem o dia'), deu('leitura · o certificado')];
    await arquivo.setInputFiles(fotoDoVisor());
    await mostra(d, ['Não li o dia: escreva.'], 'o dia que a leitura não achou é pedido');
    ok(await desligado(guardar), 'e nada é inventado');
    await arquivo.setInputFiles(fotoDoVisor());
    await mostra(d, ['Confira com o certificado na mão.'], 'a foto propõe o dia');
    const dia = campo(d, 'O dia que está no certificado');
    ok(await ate(async () => (await dia.inputValue()) === '2027-01-15'), 'o dia lido vai para o campo, e a pessoa confere');
    S.proximas[CURSO] = [deu('pessoa · Caio, com o certificado')];
    S.depois[CURSO] = [{ curso: R['curso · com o certificado do Caio'], pessoas: { [caio.id]: R['pessoa · Caio, com o certificado'] } }];
    await guardar.click();
    ok(await avisou(page, 'Curso anotado.'), 'o curso anotado');
    await mandou(() => envios(S, CURSO), { lojaId: CENTRO.id, dia: '2027-01-15', fotoRef: FOTO_NOVA }, 'o dia, a loja e a foto');
    ok(deQuem(S, CURSO) === caio.id, 'na pessoa certa');
    await mostra(d, ['Com a foto guardada', '15/01/2028', 'Ver a foto'], 'e vale por um ano');
    await semAvisos(page);
    await botao(d, 'Fechar').last().click();
    await mostra(main, ['Eva, Gil Gerente, Sônia Supervisora e Davi'], 'a lista conta de novo, sem o Caio');
    await fim(t, 'o certificado');

    // avisar quem está sem o curso
    await abrirEm(comTudo({ proximas: { [AVISAR]: [R['recusa · o curso mudou no meio'], deu('recado · o curso da Eva')] }, depois: { [AVISAR]: [{ curso: R['curso · a Eva avisada'] }] } }));
    const eva = pessoaDoCurso('Eva');
    const texto = campo(painel(page, 'Avisar Eva'), 'Pode mudar antes de mandar');
    const mandar = botao(painel(page, 'Avisar Eva'), 'Mandar');
    await tocar(botao(main, 'Avisar: Eva, Loja Centro'));
    await texto.fill('Oi  ');
    ok(await desligado(mandar), 'um recado de duas letras não vai');
    await texto.fill('Eva, vamos marcar o curso na quinta, às 15h?');
    await mandar.click();
    ok((await avisou(page, MUDOU)) && (await sumiu(painel(page, 'Avisar Eva'))), 'o curso mudou no meio: diz e fecha');
    await semAvisos(page);
    await tocar(botao(main, 'Avisar: Eva, Loja Centro'));
    await mandar.click();
    ok(await avisou(page, 'Mandada. Eva lê no começo do turno.'), 'o aviso foi, e só no turno');
    await mandou(() => envios(S, AVISAR), { lojaId: CENTRO.id, cursoId: null, texto: eva.aviso }, 'o texto que a pessoa leu, e o curso que ela viu', 2);
    ok(deQuem(S, AVISAR) === eva.id, 'à pessoa certa');
    await mostra(main, ['Avisada hoje, às 10:40. Ainda não viu.'], 'a lista diz que ela foi avisada');
    await fim(t, 'avisar do curso');
  });

  await parte(async () => {
    // a lista da noite só sai com "enviar" e o número, e quem lê é quem manda
    await abrirEm(comTudo({ aba: R['aba · show hoje'] }), {});
    g = await abrirANoite(t);
    await botao(g, 'Mandar a lista: da noite').click();
    d = painel(page, 'Mandar a lista');
    const quem = campo(d, 'Para quem');
    const mandar = botao(d, 'Mandar');
    const frase = d.getByLabel(/^Para mandar, digite/);
    S.proximas[PREPARAR] = [deu('recado · a lista'), { status: 200, corpo: { ...R['recado · a lista'], numero: 2, frase: 'enviar 2', para: GIL } }, deu('recado · a lista')];
    await quem.selectOption(ANA.id);
    await mostra(d, ['Para mandar, digite enviar 1'], 'o texto com o número dele');
    const DA_LISTA = { lojaId: CENTRO.id, tipo: 'lista', noiteId: HOJE.id, paraId: ANA.id };
    const daAna = await mandou(() => envios(S, PREPARAR), DA_LISTA, 'o recado é da noite, para a pessoa escolhida');
    await frase.fill('enviar 1');
    ok(await ligado(mandar), 'a frase certa libera o botão');
    await quem.selectOption(GIL.id);
    await mostra(d, ['Para mandar, digite enviar 2'], 'outra pessoa, outro número');
    ok((await frase.inputValue()) === '' && (await desligado(mandar)), 'e a frase se digita de novo');
    await quem.selectOption(ANA.id);
    await mostra(d, ['Para mandar, digite enviar 1'], 'de volta à primeira');
    ok((await mandou(() => envios(S, PREPARAR), DA_LISTA, 'pedir de novo é o mesmo recado', 3)) === daAna, 'com a mesma chave: não gasta outro número');
    for (const errada of ['enviar', 'enviar 2', '1']) {
      await frase.fill(errada);
      ok(await desligado(mandar), `"${errada}" não manda`);
    }
    // a placa chegou enquanto a pessoa lia: o texto novo aparece, e ela digita de novo
    S.proximas[ENVIAR] = [R['recusa · a lista mudou'], deu('recado · a lista, mandada')];
    S.depois[ENVIAR] = [{ noites: { [HOJE.id]: R['noite · a lista mandada'] } }];
    await frase.fill('enviar 1');
    await mandar.click();
    await mostra(d, ['Mudou alguma coisa depois que você abriu. Leia o texto novo e digite de novo.'], 'o que mudou no meio é dito');
    await semOTrecho(d.locator('[data-recado]'), 'Placa do couvert na entrada', 'com o texto novo na tela');
    ok((await frase.inputValue()) === '' && (await desligado(mandar)), 'e a frase se digita de novo');
    await frase.fill('enviar 1');
    await mandar.click();
    ok((await avisou(page, 'Mandada a Ana.')) && (await sumiu(d)), 'mandada');
    await foi(() => envios(S, ENVIAR), [{ lojaId: CENTRO.id, escrito: 'enviar 1' }, { lojaId: CENTRO.id, escrito: 'enviar 1' }], 'vai o que a pessoa digitou');
    ok(deQuem(S, ENVIAR) === R['recado · a lista'].id, 'e o recado que ela leu');
    await mostra(g, ['Mandada a Ana hoje, às 10:40. Ainda não viu.', 'Mandar de novo'], 'a noite diz a quem foi');
    await fim(t, 'a lista da noite');
  });

  await parte(async () => {
    // as cobranças: perguntar a quem sabe e mandar a lista a quem resolve
    await abrirEm(comTudo({ cobrancas: R['cobranças · uma multa'] }), { caminho: '/docs?aba=salao&parte=cobrancas', espera: '#salao-cobrancas-titulo' });
    const multa = R['cobranças · uma multa'].cobrancas[0];
    await tocar(botao(main, `Abrir: ${multa.nome}, Loja Centro`));
    g = painel(page, multa.nome);
    await g.locator('#salao-cobranca').waitFor({ timeout: 8000 });
    await botao(g, `Perguntar: ${multa.nome}`).click();
    d = painel(page, 'Perguntar a quem sabe');
    const texto = campo(d, 'Pode mudar antes de mandar');
    const pronto = await texto.inputValue();
    ok(await desligado(botao(d, 'Mandar')), 'sem escolher a pessoa, não pergunta');
    await campo(d, 'Para quem').selectOption(GIL.id);
    await campo(d, 'Para quem').selectOption(ANA.id);
    ok((await texto.inputValue()) === `Ana, ${pronto}`, 'o nome de quem recebe entra no texto, uma vez só');
    S.proximas[PERGUNTAR] = [deu('recado · a pergunta')];
    S.depois[PERGUNTAR] = [{ cobrancas: R['cobranças · perguntada'] }];
    await botao(d, 'Mandar').click();
    ok(await avisou(page, 'Mandada a Ana.'), 'a pergunta foi');
    await mandou(() => envios(S, PERGUNTAR), { lojaId: CENTRO.id, tipo: 'multa', chave: multa.chave, paraId: ANA.id, texto: `Ana, ${pronto}` }, 'a cobrança, a pessoa e o texto');
    await mostra(g, ['Mandada a Ana hoje, às 10:40. Ainda não viu.'], 'a cobrança diz quem foi perguntado');
    await semAvisos(page);
    await botao(g, 'Fechar').last().click();

    await botao(main, 'Mandar: a lista das cobranças, Loja Centro').click();
    d = painel(page, 'Mandar a lista, Loja Centro');
    S.proximas[PREPARAR] = [R['recusa · nada a mandar'], deu('recado · as cobranças')];
    await campo(d, 'Para quem').selectOption(ANA.id);
    await mostra(d, ['Agora não há cobrança para conferir nesta loja.'], 'sem nada a conferir, diz');
    await botao(d, 'Tentar de novo').click();
    await mostra(d, ['Para mandar, digite enviar 3'], 'e tenta de novo ali mesmo');
    await mandou(() => envios(S, PREPARAR), { lojaId: CENTRO.id, tipo: 'cobrancas', noiteId: null, paraId: ANA.id }, 'a lista das cobranças da loja', 2);
    S.proximas[ENVIAR] = [R['recusa · a frase errada'], deu('recado · as cobranças, mandadas')];
    S.depois[ENVIAR] = [{ cobrancas: R['cobranças · o resumo mandado'] }];
    await d.getByLabel(/^Para mandar, digite/).fill('Enviar 3');
    await botao(d, 'Mandar').click();
    await mostra(d, ['Para mandar, digite enviar 1.'], 'a recusa do servidor fica no diálogo');
    await botao(d, 'Mandar').click();
    ok((await avisou(page, 'Mandada a Ana.')) && (await sumiu(d)), 'a lista foi');
    await mostra(main, ['Mandada a Ana hoje, às 10:40. Ainda não viu.'], 'e a tela diz a quem');
    await fim(t, 'as cobranças a quem resolve');
  });

  await parte(async () => {
    // o vizinho reclamou: a hora, o "Baixei o som" e o desfazer
    await abrirEm(comTudo({ aba: R['aba · show hoje'] }), {});
    await tocar(botao(main, 'O vizinho reclamou'));
    d = painel(page, 'O vizinho reclamou do som');
    await campo(d, 'A que horas').fill('23:50');
    S.proximas[RECLAMOU] = [R['recusa · a hora ainda não chegou'], deu('som · reclamou')];
    S.depois[RECLAMOU] = [{ aba: R['aba · o vizinho reclamou'] }];
    await botao(d, 'Anotar').click();
    await mostra(d, ['Esta hora ainda não chegou. Confira o horário da reclamação.'], 'a hora que não chegou é dita no diálogo');
    await mandou(() => envios(S, RECLAMOU), { lojaId: CENTRO.id, hora: '23:50' }, 'a loja e a hora, e nada sobre quem reclamou');
    await campo(d, 'A que horas').fill('');
    await botao(d, 'Anotar').click();
    ok((await avisou(page, 'Anotado')) && (await sumiu(d)), 'anotado');
    await mandou(() => envios(S, RECLAMOU), { lojaId: CENTRO.id }, 'em branco, quem diz a hora é o servidor', 2);
    await semAvisos(page);
    const [som] = R['som · reclamou'];
    S.proximas[BAIXEI] = [deu('som · baixou')];
    S.depois[BAIXEI] = [{ aba: R['aba · o som baixou'] }];
    await tocar(linhas(main, /^Baixei o som: .*às 10:40/));
    ok(await avisou(page, 'Anotado, às 10:40.'), 'o som baixou, com a hora');
    await foi(() => envios(S, BAIXEI), [{ lojaId: CENTRO.id }], 'baixar leva só a loja');
    ok(deQuem(S, BAIXEI) === som.id, 'na reclamação certa');
    await mostra(main, ['Vocês baixaram às 10:40'], 'e a tela diz quando');
    ok(await ate(async () => (await linhas(main, /^Baixei o som: .*às 10:40/).count()) === 0), 'uma vez só');
    await semAvisos(page);
    const antes = vezes(S, ABA);
    S.proximas[DESFAZER_SOM] = [deu('som · desfeito')];
    await tocar(linhas(main, /^Desfazer: .*às 10:40/));
    ok((await avisou(page, 'Desfeito.')) && deQuem(S, DESFAZER_SOM) === som.id && (await ate(() => vezes(S, ABA) > antes)), 'desfazer tira a reclamação, e a tela relê');
    await fim(t, 'o som');
  });

  await parte(async () => {
    // quem trabalha: a resposta errada fica só com ela, a certa tira a aula, e o "Vi"
    const daEquipe = (mais = {}) => comTudo({ quem: 'equipe', ...mais });
    await abrirEm(daEquipe({ aulasParaMim: T['para mim · duas aulas'], recados: R['para mim · três recados'] }), { caminho: '/meu-dia', espera: CARTAO_DA_AULA });
    const aula = page.locator(CARTAO_DA_AULA);
    const [primeira, segunda] = T['para mim · duas aulas'].aulas;
    const radio = (nome) => d.getByRole('radio', { name: nome, exact: true });
    await botao(aula, `Fazer a aula: ${primeira.nome}`).click();
    d = painel(page, primeira.nome);
    const responder = botao(d, 'Responder');
    S.proximas[RESPONDER] = [FALHA, daAula('resposta · ainda não'), daAula('resposta · certa, e falta uma')];
    await radio('Na hora de montar').check();
    await responder.click();
    await mostra(d, ['Não consegui guardar agora. Tente de novo.'], 'a falha é dita');
    await semOTrecho(d, DE_DENTRO, 'sem a frase de dentro');
    await responder.click();
    await mostra(d, ['Quase. Vire a carne uma vez só. O queijo entra logo depois. Tente de novo.'], 'errou: a tela ensina, e a aula continua aberta');
    ok((await desligado(responder)) && !(await radio('Na hora de montar').isChecked()), 'e ela escolhe de novo');
    await radio('Depois de virar a carne').check();
    await responder.click();
    ok((await sumiu(d)) && (await focoEm(page, 'aula-para-fazer-recado')), 'acertou: fecha, e o recado recebe o cursor');
    await mostra(aula, ['Isso. Bom turno!', segunda.nome], 'a outra aula continua');
    ok(!(await botao(aula, `Fazer a aula: ${primeira.nome}`).count()), 'e a feita saiu');
    await foi(() => envios(S, RESPONDER), ['Na hora de montar', 'Na hora de montar', 'Depois de virar a carne'].map((resposta) => ({ aulaId: primeira.id, resposta })), 'vai só a aula e a resposta');
    // o turno acabou com a aula aberta
    await botao(aula, `Fazer a aula: ${segunda.nome}`).click();
    d = painel(page, segunda.nome);
    await radio('Fica desmarcada').check();
    S.proximas[RESPONDER] = [T['recusa · fora do turno']];
    S.aulasParaMim = T['para mim · nada'];
    await botao(d, 'Responder').click();
    ok(await sumiu(d), 'fora do turno, a aula fecha');
    await mostra(aula, ['Esta aula é para dentro do seu turno. Ela volta quando ele começar.'], 'e diz quando volta');
    ok(await ate(async () => (await botao(aula, `Fazer a aula: ${segunda.nome}`).count()) === 0), 'e ela sai da tela');

    const recados = page.locator(CARTAO_DOS_RECADOS);
    S.proximas[VI] = [deu('para mim · depois do Vi')];
    S.recados = R['para mim · depois do Vi'];
    const lido = R['para mim · três recados'].recados[0];
    await botao(recados, `Vi: ${lido.titulo}`).click();
    await mostra(recados, ['Certo. Paula Presidente sabe que você viu.', 'Uma pergunta para você'], 'visto: quem mandou fica sabendo');
    ok((await focoEm(page, 'recados-do-salao-feito')) && !(await botao(recados, `Vi: ${lido.titulo}`).count()), 'e o recado sai');
    ok(deQuem(S, VI) === lido.id && igual(envios(S, VI), [{}]), 'no recado certo, sem mais nada');
    await fim(t, 'quem trabalha');

    // sem nada, nenhum cartão; e a leitura que falha não aparece para quem trabalha
    for (const [nome, mais] of [['sem nada', {}], ['com a leitura fora do ar', { proximas: { [AULAS_PARA_MIM]: [FALHA], [RECADOS_PARA_MIM]: [FALHA] } }]]) {
      await abrirEm(daEquipe(mais), { caminho: '/meu-dia', espera: 'main' });
      ok((await ate(() => vezes(S, AULAS_PARA_MIM) > 0 && vezes(S, RECADOS_PARA_MIM) > 0)) && !(await page.locator(`${CARTAO_DA_AULA}, ${CARTAO_DOS_RECADOS}`).count()), `${nome}: nenhum cartão`);
      await semOTrecho(main, DE_DENTRO, `${nome}: nada de dentro na tela`);
      await fim(t, `Tarefas ${nome}`);
    }
  });

  await parte(async () => {
    // os ajustes das duas portas: a que recusa não desfaz a outra
    await abrirEm(comTudo());
    await botao(main, 'Ajustes').click();
    g = painel(page, 'Ajustes');
    await g.locator('#salao-ajustes-porSemana').selectOption('3');
    await g.locator('#salao-ajustes-cursoDias').selectOption('30');
    await mostra(g, ['2 alterações ainda não salvas'], 'a barra conta as duas portas');
    const doSalao = R['ajustes · centro'];
    S.proximas[SALVAR] = [{ status: 200, corpo: { ...doSalao, cursoDias: 30, versao: doSalao.versao + 1 } }];
    S.proximas[SALVAR_TREINO] = [FALHA, daAula('ajustes · salvos')];
    await botao(g, 'Salvar alterações').click();
    await mostra(g, ['1 alteração ainda não salva'], 'a porta que falhou continua por salvar');
    await semOTrecho(g, DE_DENTRO, 'os ajustes: sem a frase de dentro');
    ok((await g.locator('#salao-ajustes-porSemana').inputValue()) === '3' && (await g.locator('#salao-ajustes-cursoDias').inputValue()) === '30', 'com o que a pessoa escolheu na tela');
    await botao(g, 'Salvar alterações').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'e a segunda vez salva');
    await foi(() => envios(S, SALVAR), [{ lojaId: CENTRO.id, versao: doSalao.versao, cursoDias: 30 }], 'ao salão, uma vez, só o que mudou nele');
    const DO_TREINO = { lojaId: CENTRO.id, versao: 0, porSemana: 3 };
    await foi(() => envios(S, SALVAR_TREINO), [DO_TREINO, DO_TREINO], 'aos treinos, só o que mudou neles');
    await semAvisos(page);
    // outra pessoa salvou antes
    S.proximas[SALVAR_TREINO] = [T['recusa · os ajustes mudaram']];
    await g.locator('#salao-ajustes-porErro').selectOption('8');
    await botao(g, 'Salvar alterações').click();
    await mostra(g, ['Os ajustes mudaram depois que você abriu. Nada foi gravado: confira de novo.'], 'outra pessoa salvou antes: diz');
    await page.keyboard.press('Escape');
    d = alerta(page, 'Sair sem salvar?');
    await mostra(d, ['O que você mudou nos ajustes ainda não foi salvo.'], 'e sair pergunta antes');
    await botao(d, 'Sair sem salvar').click();
    ok(await sumiu(g), 'sair sem salvar fecha');
    await fim(t, 'os ajustes das duas portas');
  });
}
