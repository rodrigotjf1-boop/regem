import { sql } from 'drizzle-orm';
import { hojeISO } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { SEGMENTOS_DO_PERFIL } from '../../common/segmentos-do-perfil';
import { codigoDoCanal, rotuloDoCanal } from '../../common/via-do-pedido';
import { nomeDaForma } from '../../common/via-paga-no-caixa';
import { ROTULO_DO_TIPO } from '../atendimento/gestor-whatsapp';
import { itensEmUmaLinha } from '../avaliacao-pedido/nota-do-pedido';
import { cpfComMascara, telefoneComMascara } from '../contrato/textos/comum';
import { DIA, FAIXA } from '../perfil-cliente/cartao-do-cliente';
import type { Pessoa } from './a-pessoa';
import {
  Bloco, Leitor, Linha, Secao, campos, cepComTraco, comVirgula, dinheiro, emFrases, emTexto, ler, limpo, maiuscula, naHora, noDia, secao, simOuNao, soODia,
} from './copia-blocos';
import type { Executor } from './dados.comum';
import { plural } from './dados.frases';
import * as nomes from './nomes-da-ficha';
import { NO_BANCO_DE_TALENTOS, NOTA_EMITIDA, SALDO_VALE, VALE_LIVRE, premioLivre } from './o-que-tem';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE VAI NA CÓPIA DE UM CLIENTE OU DE UM CANDIDATO (CD1): tudo o que a loja tem da pessoa, em português simples. Lê pelas MESMAS linhas do mapa
// e pela mesma condição que contam e que apagam: o que a tela conta está no papel (V74), e nada de outra pessoa entra. O nome de quem trabalha
// na loja não é dado dela: quem falou pela loja é "A loja", e quem decidiu não aparece.

/** Quantas mensagens cabem: as mais recentes. A cópia diz quando ficou alguma de fora. */
export const MENSAGENS_NA_COPIA = 5000;

const ESCOLHA: Readonly<Record<string, [string, string, string]>> = {
  recomendacoes: ['Recomendações do seu jeito', 'Ligadas', 'Desligadas'],
  atendimento_personalizado: ['Lembrar como você prefere ser atendido', 'Sim', 'Não'],
  nao_analisar: ['Pediu para não ser analisado', 'Sim', 'Não'],
  maior_de_18: ['Disse que tem 18 anos ou mais', 'Sim', 'Não'],
};
const CONTOU: Readonly<Record<string, string>> = {
  time: 'Time', apelido: 'Como gosta de ser chamado', nao_gosta: 'Não gosta de', respostas_curtas: 'Prefere respostas curtas', prefere_audio: 'Prefere áudio',
  gostaria: 'Gostaria de encontrar', alergia: 'Alergia',
};
export const CHAVES_DO_QUE_CONTOU = Object.keys(CONTOU);
export const ESCOLHAS_COM_NOME = Object.keys(ESCOLHA);
const PROMOCAO: Readonly<Record<string, string>> = {
  aceite: 'Aceitou receber promoção', recusa: 'Não quis receber promoção', saida: 'Pediu para parar de receber', volta: 'Voltou a aceitar',
};

async function oCadastro(l: Leitor): Promise<Secao[]> {
  const clientes = await ler(
    l, 'cliente',
    sql`nome, telefone, cpf, total_pedidos, total_gasto, ${noDia('criado_em', l.z)} as desde, ${noDia('primeiro_pedido_em', l.z)} as primeiro, ${noDia('ultimo_pedido_em', l.z)} as ultimo`,
    sql`order by criado_em, id`,
  );
  const enderecos = await ler(l, 'cliente_endereco', sql`apelido, cep, logradouro, numero, complemento, bairro, cidade, referencia`, sql`order by principal desc, criado_em, id`);
  const [nascimento] = await ler(l, 'cliente_aniversario', sql`dia, mes`, sql`order by criado_em limit 1`, sql`dia is not null and mes is not null`);
  const escolhas = await ler(l, 'cliente_escolha', sql`distinct on (escolha) escolha, valor, ${noDia('em', l.z)} as dia`, sql`order by escolha, em desc`);
  const contou = await ler(l, 'cliente_declarado', sql`distinct on (chave) chave, valor`, sql`order by chave, atualizado_em desc`);
  const [perfil] = await ler(
    l, 'cliente_perfil', sql`segmento, faixa_habitual, dia_habitual, ticket_medio, camadas->'gosto'->'de_sempre'->>'nome' as de_sempre`, sql`order by calculado_em desc limit 1`,
  );
  const promocao = await ler(l, 'marketing_consentimento', sql`acao, ${noDia('em', l.z)} as dia`, sql`order by em, id`);
  return secao(
    'Cadastro',
    ...clientes.map((c): Bloco => ({
      chave: 'cadastros',
      campos: campos(
        ['Nome', c.nome], ['Telefone', telefoneComMascara(limpo(c.telefone))], ['CPF', cpfComMascara(limpo(c.cpf))], ['Cliente desde', c.desde], ['Primeiro pedido', c.primeiro],
        ['Último pedido', c.ultimo], ['Pedidos feitos', Number(c.total_pedidos) || ''], ['Total gasto', Number(c.total_gasto) ? dinheiro(c.total_gasto) : ''],
        ['Aniversário', nascimento ? `${String(nascimento.dia).padStart(2, '0')}/${String(nascimento.mes).padStart(2, '0')}` : ''],
      ),
    })),
    {
      chave: 'enderecos', titulo: 'Endereços',
      linhas: enderecos.map((e): Linha => ({
        forte: limpo(e.apelido) || undefined,
        texto: emFrases(comVirgula(e.logradouro, e.numero, e.complemento, e.bairro, e.cidade, cepComTraco(e.cep)), limpo(e.referencia) && `Referência: ${limpo(e.referencia)}`),
      })),
    },
    {
      titulo: 'O que você escolheu',
      linhas: escolhas.map((e): Linha => {
        const [nome, sim, nao] = ESCOLHA[e.escolha] ?? [nomes.nomeDe({}, e.escolha), 'Sim', 'Não'];
        return { forte: nome, texto: `${e.valor ? sim : nao}, em ${e.dia}.` };
      }),
    },
    {
      titulo: 'O que você contou',
      campos: campos(...contou.map((x): [string, unknown] => [CONTOU[x.chave] ?? nomes.nomeDe({}, x.chave), emTexto(x.valor)])),
    },
    perfil && {
      titulo: 'O que o Regem calcula pelos seus pedidos',
      campos: campos(
        ['Grupo', SEGMENTOS_DO_PERFIL[`perfil_${perfil.segmento}`]?.rotulo], ['Costuma pedir', comVirgula(DIA[Number(perfil.dia_habitual)], FAIXA[perfil.faixa_habitual])],
        ['Valor médio do pedido', Number(perfil.ticket_medio) ? dinheiro(perfil.ticket_medio) : ''], ['O de sempre', perfil.de_sempre],
      ),
    },
    { titulo: 'Promoções', linhas: promocao.map((x): Linha => ({ forte: x.dia, texto: `${PROMOCAO[x.acao] ?? nomes.nomeDe({}, x.acao)}.` })) },
  );
}

/** "2× Lanche da casa (sem cebola)": o produto e o que ela escreveu nele. */
const itensDe = (itens: unknown): string =>
  (Array.isArray(itens) ? itens : [])
    .map((i: any) => {
      const nome = itensEmUmaLinha([i]);
      const recado = limpo(i?.observacao ?? i?.observacoes ?? i?.obs);
      return nome && recado ? `${nome} (${recado})` : nome;
    })
    .filter(Boolean)
    .join(', ');

async function osPedidos(l: Leitor): Promise<Secao[]> {
  const pedidos = await ler(
    l, 'pedido_externo',
    sql`numero, display_id, canal, tipo, itens, total, forma_pagamento, status, observacao, documento_cliente, ${naHora('criado_em', l.z)} as quando,
        coalesce(nullif(trim(endereco), ''), nullif(concat_ws(', ', endereco_rua, endereco_numero, endereco_bairro, endereco_cidade), '')) as onde,
        (select u.nome from unidade u where u.id = pedido_externo.unidade_id) as loja`,
    sql`order by pedido_externo.criado_em desc, id`,
  );
  const notas = await ler(l, 'nota_fiscal', sql`serie, numero, chave, status, valor_total, ${noDia('coalesce(emitida_em, created_at)', l.z)} as dia`, sql`order by coalesce(emitida_em, created_at) desc, id`, NOTA_EMITIDA);
  return [
    ...secao('Pedidos', {
      chave: 'pedidos',
      linhas: pedidos.map((x): Linha => {
        const deLa = codigoDoCanal(x.canal, x.display_id, x.numero);
        return {
          forte: comVirgula(x.numero ? `Nº ${x.numero}` : '', x.quando),
          texto: emFrases(
            comVirgula(`${rotuloDoCanal(x.canal)}${deLa ? ` ${deLa}` : ''}`, x.loja), itensDe(x.itens), comVirgula(`Total ${dinheiro(x.total)}`, limpo(x.forma_pagamento) && nomeDaForma(x.forma_pagamento)),
            x.tipo === 'retirada' ? 'Retirada na loja' : limpo(x.onde) && `Entrega em ${limpo(x.onde)}`, limpo(x.observacao) && `Observação: ${limpo(x.observacao)}`,
            limpo(x.documento_cliente) && `CPF na nota: ${cpfComMascara(limpo(x.documento_cliente))}`, x.status === 'cancelado' && 'Cancelado',
          ),
        };
      }),
    }),
    ...secao('Notas fiscais', {
      chave: 'notas',
      linhas: notas.map((n): Linha => ({
        forte: `Nota nº ${n.numero}, série ${n.serie}, de ${n.dia}`,
        texto: emFrases(dinheiro(n.valor_total), limpo(n.chave) && `Chave ${limpo(n.chave)}`, n.status === 'cancelada' && 'Cancelada'),
      })),
    }),
  ];
}

async function osBeneficios(l: Leitor): Promise<Secao[]> {
  const saldos = await ler(l, 'cashback_saldo', sql`tipo, saldo, ${noDia('expira_em', l.z)} as ate`, sql`order by tipo`, SALDO_VALE);
  const pontos = await ler(l, 'fidelidade_cliente', sql`pontos, (select f.nome from fidelidade_plano f where f.id = fidelidade_cliente.plano_id) as plano`, sql`order by id`, sql`pontos > 0`);
  const vales = await ler(l, 'cashback_vale', sql`descricao, valor, ${noDia('criado_em', l.z)} as dia`, sql`order by criado_em, id`, VALE_LIVRE);
  const resgates = await ler(
    l, 'fidelidade_resgate', sql`${noDia('ganho_em', l.z)} as dia, ${noDia('prazo_em', l.z)} as ate, (select f.nome from fidelidade_plano f where f.id = fidelidade_resgate.plano_id) as plano`,
    sql`order by ganho_em, id`, VALE_LIVRE,
  );
  const premios = await ler(l, 'clube_direito', sql`premio_nome, premio_descricao, ${soODia('valido_ate')} as ate`, sql`order by valido_ate, id`, premioLivre(hojeISO()));
  const extrato = await ler(l, 'cashback_movimento', sql`tipo, delta, ${noDia('criado_em', l.z)} as dia`, sql`order by criado_em desc, id`);
  const vale = (ate: unknown) => (ate ? `, até ${ate}` : '');
  const emPontos = (v: unknown) => plural(Math.round(Math.abs(Number(v))), 'ponto', 'pontos');
  return secao(
    'Benefícios',
    { chave: 'cashback', linhas: saldos.filter((x) => x.tipo === 'valor').map((x): Linha => ({ forte: 'Cashback', texto: `${dinheiro(x.saldo)}${vale(x.ate)}.` })) },
    {
      chave: 'pontos',
      linhas: [
        ...saldos.filter((x) => x.tipo === 'pontos').map((x): Linha => ({ forte: 'Pontos', texto: `${emPontos(x.saldo)}${vale(x.ate)}.` })),
        ...pontos.map((x): Linha => ({ forte: limpo(x.plano) || 'Fidelidade', texto: `${emPontos(x.pontos)}.` })),
      ],
    },
    {
      chave: 'premios',
      linhas: [
        ...vales.map((x): Linha => ({ forte: limpo(x.descricao) || 'Vale', texto: `${dinheiro(x.valor)}, desde ${x.dia}.` })),
        ...resgates.map((x): Linha => ({ forte: limpo(x.plano) || 'Fidelidade', texto: `Um prêmio para usar, desde ${x.dia}${vale(x.ate)}.` })),
        ...premios.map((x): Linha => ({ forte: limpo(x.premio_nome), texto: emFrases(x.premio_descricao, `Vale até ${x.ate}`) })),
      ],
    },
    {
      titulo: 'O que entrou e o que saiu do cashback',
      linhas: extrato.map((x): Linha => ({ forte: x.dia, texto: `${Number(x.delta) < 0 ? 'Saiu' : 'Entrou'} ${x.tipo === 'pontos' ? emPontos(x.delta) : dinheiro(Math.abs(Number(x.delta)))}.` })),
    },
  );
}

/** A mensagem sem texto: o que veio. O arquivo em si fica no WhatsApp, não no Regem. */
const SEM_TEXTO: Readonly<Record<string, string>> = {
  image: '(foto)', imagem: '(foto)', audio: '(áudio)', video: '(vídeo)', document: '(documento)', documento: '(documento)', sticker: '(figurinha)', location: '(localização)', reaction: '(reação)',
};

async function asConversas(l: Leitor, tem: boolean): Promise<Secao[]> {
  const cabem = MENSAGENS_NA_COPIA + 1;
  const quando = sql`${naHora('criado_em', l.z)} as quando, extract(epoch from criado_em)::float8 as em`;
  const doWhatsapp = await ler(l, 'whatsapp_mensagem', sql`direcao, tipo, texto, ${quando}`, sql`order by criado_em desc, id limit ${cabem}`);
  const turnos = await ler(l, 'atendente_turno', sql`pergunta, resposta, ${quando}`, sql`order by criado_em desc, id limit ${cabem}`);
  const doChat = await ler(l, 'chat_plataforma_msg', sql`direcao, texto, canal, ${quando}`, sql`order by criado_em desc, id limit ${cabem}`);
  const recados = await ler(l, 'entrega_recado', sql`texto, ${quando}`, sql`order by criado_em desc, id limit ${cabem}`);
  // O atendente guarda a pergunta e a resposta à parte: só entra o que veio antes da primeira mensagem guardada, para a mesma fala não sair duas vezes.
  const desde = doWhatsapp.length ? Math.min(...doWhatsapp.map((x) => Number(x.em))) : Infinity;
  const fala = (x: any, quem: string, texto: string) => ({ em: Number(x.em), linha: { forte: `${quem}, ${x.quando}`, texto } });
  const falas = [
    ...doWhatsapp.map((x) => fala(x, x.direcao === 'entrada' ? 'Você' : 'A loja', limpo(x.texto) || (SEM_TEXTO[x.tipo] ?? '(sem texto)'))),
    ...turnos.filter((x) => Number(x.em) < desde).flatMap((x) => [fala(x, 'Você', limpo(x.pergunta)), fala(x, 'A loja', limpo(x.resposta))]),
    ...doChat.map((x) => fala(x, `${x.direcao === 'entrada' ? 'Você' : 'A loja'}, no ${rotuloDoCanal(x.canal)}`, limpo(x.texto))),
    ...recados.map((x) => fala(x, 'Você, recado para a entrega', limpo(x.texto))),
  ].filter((x) => x.linha.texto).sort((a, b) => a.em - b.em);
  if (!falas.length && !tem) return [];
  const vao = falas.slice(-MENSAGENS_NA_COPIA);
  return secao('Conversas', {
    chave: 'conversas',
    linhas: vao.length ? vao.map((x) => x.linha) : [{ texto: 'Não há mensagens guardadas. Só o registro de que houve conversa.' }],
    ...(vao.length < falas.length ? { nota: `Aqui vão as ${MENSAGENS_NA_COPIA.toLocaleString('pt-BR')} mais recentes. As mais antigas, peça à loja.` } : {}),
  });
}

async function oAtendimento(l: Leitor): Promise<Secao[]> {
  const avaliacoes = await ler(
    l, 'pedido_avaliacao', sql`nota, pesou, comentario, ${noDia('criado_em', l.z)} as dia, (select x.numero from pedido_externo x where x.id = pedido_avaliacao.pedido_id) as pedido`,
    sql`order by criado_em desc, id`,
  );
  const casos = await ler(
    l, 'atendimento_chamado', sql`tipo, status, decisao, pedido_numero, ${noDia('criado_em', l.z)} as dia, ${noDia('resolvido_em', l.z)} as resolvido`, sql`order by criado_em desc, id`,
  );
  const daLoja = (tabela: string) => sql`(select u.nome from unidade u where u.id = ${sql.raw(tabela)}.unidade_id) as loja`;
  const naoBuscadas = await ler(l, 'retirada_nao_buscada', sql`numero, total, ${noDia('em', l.z)} as dia, ${daLoja('retirada_nao_buscada')}`, sql`order by em desc, id`);
  const retirada = await ler(l, 'retirada_cliente', sql`situacao, motivo, ${noDia('em', l.z)} as dia, ${daLoja('retirada_cliente')}`, sql`order by em desc, id`);
  const [fora] = await ler(l, 'marketing_optout', sql`${noDia('min(criado_em)', l.z)} as dia, count(*)::int as n`, sql``);
  return [
    ...secao('Avaliações', {
      chave: 'avaliacoes',
      linhas: avaliacoes.map((a): Linha => ({
        forte: comVirgula(a.dia, a.pedido && `pedido nº ${a.pedido}`),
        texto: emFrases(`Nota ${a.nota}`, Array.isArray(a.pesou) && a.pesou.length && `O que pesou: ${a.pesou.join(', ')}`, limpo(a.comentario) && `Você escreveu: ${limpo(a.comentario)}`),
      })),
    }),
    ...secao('Casos no Atendimento', {
      chave: 'casos',
      linhas: casos.map((c): Linha => ({
        forte: comVirgula(c.dia, c.pedido_numero && `pedido ${c.pedido_numero}`),
        texto: emFrases(
          ROTULO_DO_TIPO[c.tipo] ?? 'Atendimento', c.decisao === 'aceito' && 'A loja aceitou', c.decisao === 'recusado' && 'A loja não aceitou',
          c.status === 'resolvido' ? (c.resolvido ? `Resolvido em ${c.resolvido}` : 'Resolvido') : 'Ainda aberto',
        ),
      })),
    }),
    ...secao('Retiradas não buscadas', {
      chave: 'naoBuscadas',
      linhas: naoBuscadas.map((r): Linha => ({
        forte: comVirgula(r.dia, r.numero && `pedido ${r.numero}`, r.loja), texto: emFrases('O pedido ficou pronto e não foi buscado', `Total: ${dinheiro(r.total)}`),
      })),
      nota: 'Por esta conta, a loja pode pedir que a retirada seja paga antes.',
    }),
    ...secao('Decisão sobre a retirada', {
      chave: 'decisaoRetirada',
      linhas: retirada.map((r): Linha => ({
        forte: comVirgula(r.dia, r.loja),
        texto: emFrases(r.situacao === 'bloqueado' ? 'A loja bloqueou a retirada neste cadastro' : 'A loja liberou a retirada neste cadastro', limpo(r.motivo) && `Motivo: ${limpo(r.motivo)}`),
      })),
    }),
    ...secao('Lista de quem não recebe promoção', !!fora?.n && { chave: 'semPromocao', linhas: [{ texto: `O seu número está nela desde ${fora.dia}. É por isso que a loja não manda promoção.` }] }),
  ];
}

const lista = (n: Readonly<Record<string, string>>, codigos: unknown): string => (Array.isArray(codigos) ? codigos : []).map((c) => nomes.nomeDe(n, c)).filter(Boolean).join(', ');

async function aVaga(l: Leitor): Promise<Secao[]> {
  const fichas = await ler(
    l, 'candidato',
    sql`id::text as id, nome, telefone, email, ${soODia('nascimento')} as nascimento, sexo, maior_de_18, cep, rua, numero, complemento, bairro, cidade, funcoes, setores, tipo_vaga, escala,
        dias, obs_horarios, turno, experiencia, liderou, estuda, grau_estudo, escola, turno_estudo, cursos_situacao, trabalhando, comeca, meios_transporte, conducoes, uber_motivo, uber_obs,
        valor_ida, valor_volta, tempo_ate_loja, volta_noite, gasto_dia, ctps_digital, conta_banco, adaptacao, respostas, pre_respostas, situacao, ${noDia('recebido_em', l.z)} as recebida,
        ${naHora('entrevista_em', l.z)} as entrevista, (select u.nome from unidade u where u.id = candidato.unidade_id) as loja, ${NO_BANCO_DE_TALENTOS} as no_banco,
        ${noDia('comunicacao_aceita_em', l.z)} as aceitou, ${noDia('banco_aceito_em', l.z)} as banco, ${noDia('banco_cancelado_em', l.z)} as saiu_do_banco`,
    sql`order by recebido_em desc, id`,
  );
  const experiencias = await ler(l, 'candidato_experiencia', sql`candidato_id::text as ficha, tipo, empresa, funcao, cargo, equipe, tempo, vinculo, atual, descricao`, sql`order by tipo desc, ordem, id`);
  const cursos = await ler(l, 'candidato_curso', sql`candidato_id::text as ficha, nome, onde, situacao`, sql`order by ordem, id`);
  const conversas = await ler(l, 'pre_entrevista', sql`${noDia('iniciada_em', l.z)} as comecou, ${noDia('concluida_em', l.z)} as terminou`, sql`order by iniciada_em, id`);
  const decisoes = await ler(l, 'candidato_decisao', sql`decisao, motivo, ${noDia('decidido_em', l.z)} as dia, (select u.nome from unidade u where u.id = candidato_decisao.unidade_id) as loja`, sql`order by decidido_em, id`);
  const texto = (o: any, k: string) => (o && typeof o === 'object' ? limpo(o[k]) : '');
  return [
    ...secao(
      fichas.length > 1 ? 'Fichas de vaga' : 'Ficha da vaga',
      ...fichas.flatMap((f): Bloco[] => [
        {
          chave: 'fichas', titulo: `Mandada em ${f.recebida}, para a ${limpo(f.loja)}`,
          campos: campos(
            ['Nome', f.nome], ['Telefone', telefoneComMascara(limpo(f.telefone))], ['E-mail', f.email], ['Nascimento', f.nascimento], ['Tem 18 anos ou mais', simOuNao(f.maior_de_18)],
            ['Sexo', nomes.nomeDe(nomes.SEXO, f.sexo)], ['Endereço', comVirgula(f.rua, f.numero, f.complemento, f.bairro, f.cidade, cepComTraco(f.cep))],
            ['Vaga', (Array.isArray(f.funcoes) ? f.funcoes : []).map(nomes.nomeDaFuncao).join(', ')], ['Tem prática em', lista(nomes.SETOR, f.setores)],
            ['Tipo de vaga', nomes.nomeDe(nomes.TIPO_DA_VAGA, f.tipo_vaga)], ['Escala', f.escala], ['Dias', lista(nomes.DIA, f.dias)], ['Turno', nomes.nomeDe(nomes.TURNO, f.turno)],
            ['Sobre os horários', f.obs_horarios], ['Já trabalhou na área', nomes.nomeDe(nomes.PRATICA, f.experiencia)], ['Já liderou equipe', simOuNao(f.liderou)],
            ['Estuda agora', simOuNao(f.estuda)], ['Estudo', nomes.nomeDe(nomes.GRAU, f.grau_estudo)], ['Onde estuda ou estudou', f.escola], ['Turno do estudo', nomes.nomeDe(nomes.TURNO_DO_ESTUDO, f.turno_estudo)],
            ['Cursos', nomes.nomeDe(nomes.CURSO, f.cursos_situacao)], ['Trabalha agora', simOuNao(f.trabalhando)], ['Pode começar', nomes.nomeDe(nomes.COMECA, f.comeca)],
            ['Como vai até a loja', lista(nomes.MEIO, f.meios_transporte)], ['Conduções por trecho', f.conducoes], ['Por que usa aplicativo de corrida', comVirgula(nomes.nomeDe(nomes.UBER, f.uber_motivo), f.uber_obs)],
            ['Gasto na ida', f.valor_ida == null ? '' : dinheiro(f.valor_ida)], ['Gasto na volta', f.valor_volta == null ? '' : dinheiro(f.valor_volta)],
            ['CNH', nomes.nomeDe(nomes.SIM_OU_NAO, texto(f.respostas, 'cnh'))], ['Moto', nomes.nomeDe(nomes.SIM_OU_NAO, texto(f.respostas, 'moto'))],
            ['Trabalha em feriado', nomes.nomeDe(nomes.SIM_OU_NAO, texto(f.respostas, 'feriados'))], ['Já trabalhou aqui', nomes.nomeDe(nomes.SIM_OU_NAO, texto(f.respostas, 'ja_trabalhou'))],
            ['Quem indicou', texto(f.respostas, 'indicado_por')], ['Como soube da vaga', nomes.nomeDe(nomes.ORIGEM, texto(f.respostas, 'origem_declarada'))], ['Sobre você', texto(f.respostas, 'sobre')],
            ['Situação na loja', nomes.nomeDe(nomes.SITUACAO, f.situacao)], ['Entrevista marcada', f.entrevista],
            ['Ficar no banco de talentos', f.banco ? `Aceitou em ${f.banco}${f.saiu_do_banco ? ` e saiu em ${f.saiu_do_banco}` : ''}` : ''],
          ),
        },
        {
          titulo: 'Experiência',
          linhas: experiencias.filter((e) => e.ficha === f.id).map((e): Linha => ({
            forte: comVirgula(e.funcao || nomes.nomeDe(nomes.CARGO, e.cargo), e.empresa),
            texto: emFrases(nomes.nomeDe(nomes.TEMPO, e.tempo), nomes.nomeDe(nomes.VINCULO, e.vinculo), limpo(e.equipe) && `Equipe de ${nomes.nomeDe(nomes.EQUIPE, e.equipe)}`, e.atual && 'Trabalho atual', e.descricao),
          })),
        },
        { titulo: 'Cursos', linhas: cursos.filter((c) => c.ficha === f.id).map((c): Linha => ({ forte: limpo(c.nome), texto: emFrases(c.onde, nomes.nomeDe(nomes.CURSO, c.situacao)) })) },
        {
          titulo: 'O que você respondeu pelo WhatsApp',
          campos: campos(
            ['Experiência', texto(f.pre_respostas, 'experiencia')], ['Dias', texto(f.pre_respostas, 'dias')], ['Tempo até a loja', nomes.nomeDe(nomes.ATE_A_LOJA, f.tempo_ate_loja)],
            ['Transporte na volta, à noite', nomes.nomeDe(nomes.TEM, f.volta_noite)], ['Sobre a volta', texto(f.pre_respostas, 'volta_turno')], ['Gasto por dia', f.gasto_dia == null ? texto(f.pre_respostas, 'gasto') : dinheiro(f.gasto_dia)],
            ['Carteira de trabalho digital', nomes.nomeDe(nomes.TEM, f.ctps_digital)], ['Conta no banco', simOuNao(f.conta_banco)], ['O que precisa para trabalhar', f.adaptacao || texto(f.pre_respostas, 'adaptacao')],
          ),
        },
      ]),
      { chave: 'entrevistas', titulo: 'Conversa da vaga', linhas: conversas.map((c): Linha => ({ texto: `Pelo WhatsApp. Começou em ${c.comecou}${c.terminou ? ` e terminou em ${c.terminou}` : ', e não terminou'}.` })) },
    ),
    ...secao('Banco de talentos', {
      chave: 'talentos',
      linhas: fichas.filter((f) => f.no_banco).map((f): Linha => ({ texto: `Você aceitou receber aviso de vaga em ${f.aceitou}.` })),
    }),
    ...secao('Decisão da vaga', {
      chave: 'decisoes',
      linhas: decisoes.map((d): Linha => ({
        forte: comVirgula(d.dia, d.loja), texto: emFrases(nomes.nomeDe(nomes.DECISAO, d.decisao), limpo(d.motivo) && maiuscula(nomes.nomeDe(nomes.MOTIVO, d.motivo))),
      })),
    }),
  ];
}

/** Tudo o que a loja tem desta pessoa, na ordem da tela. `temConversa`: a contagem disse que há; sem mensagem guardada, a cópia diz isso. */
export async function lerACopia(ex: Executor, p: Pessoa, o: { fuso: string | null; daVagaPrimeiro: boolean; temConversa: boolean }): Promise<Secao[]> {
  const l: Leitor = { ex, p, z: fusoValido(o.fuso) };
  const doCliente = [...(await oCadastro(l)), ...(await osPedidos(l)), ...(await osBeneficios(l)), ...(await asConversas(l, o.temConversa)), ...(await oAtendimento(l))];
  const daVaga = await aVaga(l);
  return o.daVagaPrimeiro ? [...daVaga, ...doCliente] : [...doCliente, ...daVaga];
}
