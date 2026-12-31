import { sql } from 'drizzle-orm';
import { decifrar } from '../../common/cifra-segredo';
import { fusoValido } from '../../common/dia-util';
import type { DocumentoMontado } from '../contrato/textos/comum';
import { cpfComMascara, telefoneComMascara } from '../contrato/textos/comum';
import { nomes as emLista } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { contratoDeHoje } from '../prazos-pessoas/prazos-pessoas.leitura';
import { lerCursosDoSalao } from '../regras-do-salao/o-que-e-dela';
import { lerOQueEDela } from '../saude-trabalho/o-que-e-dela';
import { lerDaCozinha } from '../seguranca-alimentos/o-que-e-dela';
import { lerAulasDela } from '../treino-equipe/o-que-e-dela';
import { linhas } from './a-pessoa';
import { Bloco, Linha, Secao, campos, cepComTraco, comVirgula, dinheiro, emFrases, limpo, maiuscula, naHora, noDia, secao, soODia } from './copia-blocos';
import type { Executor } from './dados.comum';
import * as nomes from './nomes-da-ficha';
import { CONTRATO_ASSINADO, FERIAS_NA_ESCALA, LICENCA_DO_PAI, calaOAcidente } from './o-que-tem';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE VAI NA CÓPIA DE QUEM TRABALHA OU TRABALHOU NA LOJA (CD1): o cadastro, o contrato, as férias e a licença, o ponto, os recibos, a escala (só a
// parte dela), as fotos do ponto, o que a saúde e segurança anotou (o dia do exame, os treinos, o equipamento, a nomeação para a prevenção e o
// acidente de trabalho) e o que a cozinha tem (o curso, o que
// foi mandado e os dias fora da comida). O papel do exame e o do médico não estão aqui porque o Regem não guarda. O nome de colega não aparece: a escala sai pela
// alocação dela, e o motivo que a loja escreveu num ajuste do ponto (que pode citar outra pessoa) fica de fora, com o aviso de que ele existe.
//
// Sem `comValores` (o pedido foi anotado pela gerência), o salário, a proteção e o acidente nem são lidos, e o texto do contrato, que traz o salário
// escrito, fica de fora: o papel diz o que falta e quem entrega. Do acidente ele diz "se houver", e diz sempre: por aqui ninguém descobre que houve
// um. O resto segue igual, porque a gerência já vê: os recibos nas Contas do dia, e o dia do exame e os treinos em Pessoas › Saúde e segurança.

const VINCULO: Readonly<Record<string, string>> = { clt: 'CLT', horista: 'Horista', diarista: 'Diarista', pj: 'Pessoa jurídica', autonomo: 'Autônomo', intermitente: 'Intermitente', mei: 'MEI' };
const MARCACAO: Readonly<Record<string, string>> = { entrada: 'entrada', saida: 'saída', intervalo_inicio: 'saída para o intervalo', intervalo_fim: 'volta do intervalo' };
const AJUSTE: Readonly<Record<string, string>> = { abono: 'Abono', atestado: 'Atestado', justificativa: 'Justificativa', desconsideracao: 'Marcação que não valeu' };
const CHAVE_PIX: Readonly<Record<string, string>> = { cpf: 'CPF', celular: 'celular', email: 'e-mail', aleatoria: 'aleatória' };
/** O contrato: o que foi feito na Contratação e o que a loja anotou nos prazos. */
const CONTRATO: Readonly<Record<string, string>> = {
  clt_12x36: 'CLT, 12 por 36', clt_5x2: 'CLT, 5 por 2', clt: 'CLT', experiencia: 'CLT, na experiência', intermitente: 'Intermitente',
};
const emReais = (centavos: unknown): string => (centavos == null ? '' : dinheiro(Number(centavos) / 100));
/** O que a cópia pedida pela gerência não leva, e quem entrega. */
const oQueFalta = (temContrato: boolean, semAcidente: boolean): Linha => {
  const falta = ['o salário', 'a data de proteção no emprego', ...(temContrato ? ['o texto do que você assinou'] : []), ...(semAcidente ? ['o registro de acidente de trabalho, se houver,'] : [])];
  return { forte: 'O que não está aqui', texto: `${maiuscula(emLista(falta))} não estão nesta cópia. Quem entrega é o presidente da empresa: peça a ele.` };
};

/** A chave Pix é da pessoa e sai inteira; a que este servidor não abre sai só pelo tipo. */
function aChavePix(tipo: unknown, cifrada: unknown): string {
  if (!cifrada) return '';
  const qual = CHAVE_PIX[limpo(tipo)];
  try {
    return `${decifrar(String(cifrada))}${qual ? ` (${qual})` : ''}`;
  } catch {
    return `Guardada${qual ? ` (${qual})` : ''}. Para conferir, peça na loja`;
  }
}
const asDeficiencias = (d: any): string => (d && typeof d === 'object' ? Object.keys(nomes.DEFICIENCIA).filter((k) => d[k] === true).map((k) => nomes.DEFICIENCIA[k]).join(', ') : '');
const osDependentes = (d: any): Linha[] =>
  (Array.isArray(d) ? d : []).filter((x) => limpo(x?.nome)).map((x) => ({ forte: limpo(x.nome), texto: emFrases(/^\d{4}-\d{2}-\d{2}$/.test(limpo(x.nascimento)) && `Nascimento: ${limpo(x.nascimento).split('-').reverse().join('/')}`) }));

/** Os textos que ela assinou, como foram guardados no contrato. */
const osDocumentos = (conteudo: any): Bloco[] =>
  (Array.isArray(conteudo?.documentos) ? (conteudo.documentos as DocumentoMontado[]) : []).map((d) => ({
    titulo: limpo(d.titulo),
    linhas: [
      ...(limpo(d.abertura) ? [{ texto: limpo(d.abertura) }] : []),
      ...(Array.isArray(d.clausulas) ? d.clausulas : []).map((c): Linha => ({ ...(limpo(c.titulo) ? { forte: limpo(c.titulo) } : {}), texto: limpo(c.texto) })),
      ...(limpo(d.aceite) ? [{ forte: 'Declaração de leitura e aceite', texto: limpo(d.aceite) }] : []),
    ],
  }));

/**
 * Tudo o que a loja tem de quem trabalha ou trabalhou nela. Pessoa que não existe mais: `null`. `contador`: com quem estão os papéis dos exames.
 * `comValores`: com o salário e a proteção.
 */
export async function lerACopiaDaEquipe(
  ex: Executor, tenantId: string, colaboradorId: string, o: { fuso: string | null; contador: string | null; comValores: boolean; hoje: string },
): Promise<Secao[] | null> {
  const z = fusoValido(o.fuso);
  const soComValores = (coluna: string) => (o.comValores ? sql.raw(coluna) : sql`null`);
  const dela = sql`tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid`;
  const ler = async (consulta: ReturnType<typeof sql>): Promise<any[]> => linhas(await ex.execute(consulta));

  const [c] = await ler(sql`
    select c.nome, c.telefone, c.email, c.matricula, c.vinculo::text as vinculo, ${noDia('c.created_at', z)} as desde, ${soODia('c.desligamento_data')} as saiu, f.nome as funcao, u.nome as loja,
           d.cpf, d.pis, d.sexo, ${soODia('d.data_nascimento')} as nascimento, d.nome_civil, d.nome_social, d.raca_cor, d.grau_instr, d.estado_civil, d.end_cep, d.end_logradouro, d.end_numero,
           d.end_complemento, d.end_bairro, d.end_cidade, d.end_uf, d.deficiencia, d.dependentes, d.pix_tipo, d.pix_chave_cifrada,
           a.vinculo as a_vinculo, ${soODia('coalesce(a.data_inicio, p.admissao)')} as entrou, ${soComValores('a.salario_mes_centavos')} as a_salario,
           ${soComValores('a.hora_dia_centavos')} as hora_dia, ${soComValores('a.hora_noite_centavos')} as hora_noite,
           p.contrato as p_contrato, p.admissao::text as p_admissao, ${soComValores('p.salario_centavos')} as p_salario,
           ${o.comValores ? soODia('p.protegida_ate') : sql`null`} as protegida_ate, ${soODia('p.ultimas_ferias')} as ultimas_ferias, p.nunca_tirou, p.licenca_certa is not null as licenca_certa,
           to_char(${LICENCA_DO_PAI}, 'DD/MM/YYYY') as licenca,
           (select count(*)::int from prazo_pessoa_comprovante x where x.tenant_id = c.tenant_id and x.colaborador_id = c.id) as comprovantes,
           (select count(*)::int from admissao_documento x join admissao a on a.id = x.admissao_id and a.tenant_id = x.tenant_id
             where a.tenant_id = c.tenant_id and a.colaborador_id = c.id and x.substituido_em is null) as documentos
      from colaborador c
      left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
      left join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
      left join colaborador_dados_pessoais d on d.colaborador_id = c.id and d.tenant_id = c.tenant_id
      left join prazo_pessoa_dados p on p.colaborador_id = c.id and p.tenant_id = c.tenant_id
      left join lateral (
        select x.vinculo, x.data_inicio, x.salario_mes_centavos, x.hora_dia_centavos, x.hora_noite_centavos from admissao x
         where x.tenant_id = c.tenant_id and x.colaborador_id = c.id and x.situacao <> 'encerrada' order by x.data_inicio desc nulls last, x.id limit 1) a on true
     where c.id = ${colaboradorId}::uuid and c.tenant_id = ${tenantId}::uuid`);
  if (!c) return null;
  // Quem era intermitente e passou a CLT por aditivo: o cadastro já diz o contrato novo, e o da Contratação não vale mais.
  const daContratacao = !!c.a_vinculo && !(c.a_vinculo === 'intermitente' && c.vinculo !== 'intermitente');
  const contrato = daContratacao ? c.a_vinculo : c.p_contrato && contratoDeHoje(c.p_contrato, c.vinculo, c.p_admissao, o.hoje);
  const salario = emReais(daContratacao ? c.a_salario : c.p_salario);
  const daHora = daContratacao && c.hora_dia != null ? `${emReais(c.hora_dia)} de dia e ${emReais(c.hora_noite)} à noite` : '';
  const naEscala = await ler(sql`
    select ${soODia('data')} as de, ${soODia('coalesce(data_fim, data)')} as ate from dia_especial where ${dela} and ${FERIAS_NA_ESCALA} order by data, id`);
  const contratos = await ler(sql`
    select conteudo, tipo, ${noDia('coalesce(assinado_em, anexado_em)', z)} as dia from contrato_envelope where ${dela} and ${CONTRATO_ASSINADO} order by coalesce(assinado_em, anexado_em), id`);
  const marcacoes = await ler(sql`
    select tipo, to_char(marcado_em at time zone ${z}, 'DD/MM/YYYY') as dia, to_char(marcado_em at time zone ${z}, 'HH24:MI') as hora from ponto_marcacao where ${dela} order by marcado_em, nsr`);
  const ajustes = await ler(sql`select tipo, minutos, ${soODia('data')} as dia from ponto_ajuste where ${dela} order by data, created_at`);
  const afastamentos = await ler(sql`select dias, ${soODia('primeiro_dia')} as dia from ponto_afastamento where ${dela} order by primeiro_dia`);
  const recibos = await ler(sql`
    select ${soODia('data')} as dia, bruto_centavos, inss_centavos, liquido_centavos, ${noDia('paga_em', z)} as paga from conta_do_dia where ${dela} and paga_em is not null order by data, id`);
  const escala = await ler(sql`
    select ${soODia('e.data')} as dia, t.nome as turno, to_char(coalesce(e.hora_inicio_override, t.hora_inicio), 'HH24:MI') as de, to_char(coalesce(e.hora_fim_override, t.hora_fim), 'HH24:MI') as ate
      from escala_alocacao e left join turno t on t.id = e.turno_id and t.tenant_id = e.tenant_id
     where e.tenant_id = ${tenantId}::uuid and e.colaborador_id = ${colaboradorId}::uuid and e.deleted_at is null order by e.data, de, e.id`);
  const saude = await lerOQueEDela(ex, tenantId, colaboradorId, o.fuso, o.comValores);
  const cozinha = await lerDaCozinha(ex, tenantId, colaboradorId, o.fuso);
  const doSalao = [...(await lerCursosDoSalao(ex, tenantId, colaboradorId)), ...(await lerAulasDela(ex, tenantId, colaboradorId))];
  const fotos = await ler(sql`select foto_ref as endereco, ${naHora('marcado_em', z)} as quando from ponto_marcacao where ${dela} and foto_ref is not null order by marcado_em desc, nsr desc`);

  const porDia = new Map<string, string[]>();
  for (const m of marcacoes) porDia.set(m.dia, [...(porDia.get(m.dia) ?? []), `${MARCACAO[m.tipo] ?? limpo(m.tipo)} ${m.hora}`]);
  return [
    ...secao(
      contratos.length ? 'Cadastro e contrato' : 'Cadastro',
      {
        campos: campos(
          ['Nome', c.nome], ['Nome no documento', limpo(c.nome_civil) === limpo(c.nome) ? '' : c.nome_civil], ['Nome social', c.nome_social], ['CPF', cpfComMascara(limpo(c.cpf))], ['PIS', c.pis],
          ['Nascimento', c.nascimento], ['Telefone', telefoneComMascara(limpo(c.telefone))], ['E-mail', c.email],
          ['Endereço', comVirgula(c.end_logradouro, c.end_numero, c.end_complemento, c.end_bairro, c.end_uf ? `${limpo(c.end_cidade)}/${limpo(c.end_uf)}` : c.end_cidade, cepComTraco(c.end_cep))],
          ['Função', c.funcao], ['Loja', c.loja], ['Vínculo', nomes.nomeDe(VINCULO, c.vinculo)], ['Matrícula', c.matricula], ['No cadastro desde', c.desde], ['Saiu em', c.saiu],
          ['Sexo', nomes.nomeDe(nomes.SEXO, c.sexo)], ['Raça ou cor', nomes.nomeDe(nomes.RACA, c.raca_cor)], ['Escolaridade', nomes.nomeDe(nomes.ESCOLARIDADE, c.grau_instr)],
          ['Estado civil', nomes.nomeDe(nomes.ESTADO_CIVIL, c.estado_civil)], ['Deficiência', asDeficiencias(c.deficiencia)], ['Chave Pix', aChavePix(c.pix_tipo, c.pix_chave_cifrada)],
        ),
        ...(Number(c.documentos) ? { nota: 'Os documentos que você mandou na admissão também estão guardados. Para conferir, peça na loja.' } : {}),
      },
      { titulo: 'Dependentes', linhas: osDependentes(c.dependentes) },
      {
        titulo: 'O contrato',
        campos: campos(['Entrou em', c.entrou], ['Contrato', nomes.nomeDe(CONTRATO, contrato)], ['Salário por mês', salario], ['Valor da hora', daHora], ['Tem proteção no emprego até', c.protegida_ate]),
      },
      { chave: 'contratos', titulo: 'O que você assinou', linhas: contratos.map((x): Linha => ({ forte: x.tipo === 'termo_imagem' ? 'Termo de imagem e voz' : 'Contrato e documentos', texto: `Em ${x.dia}.` })) },
      !o.comValores && { linhas: [oQueFalta(contratos.some((x) => x.tipo !== 'termo_imagem'), calaOAcidente(o.comValores))] },
      ...contratos.filter((x) => o.comValores || x.tipo === 'termo_imagem').flatMap((x) => osDocumentos(x.conteudo)),
    ),
    ...secao('Férias e licença', {
      chave: 'ferias',
      linhas: [
        ...(c.ultimas_ferias || c.nunca_tirou ? [{ forte: 'Últimas férias', texto: c.ultimas_ferias ? `A partir de ${c.ultimas_ferias}.` : 'Você ainda não tirou.' }] : []),
        ...naEscala.map((x): Linha => ({ forte: 'Férias na escala', texto: x.de === x.ate ? `Em ${x.de}.` : `De ${x.de} a ${x.ate}.` })),
        ...(c.licenca ? [{ forte: 'Licença do pai', texto: c.licenca_certa ? `A partir de ${c.licenca}.` : `Prevista para ${c.licenca}.` }] : []),
      ],
    }),
    ...secao(
      'Ponto',
      { chave: 'marcacoes', linhas: [...porDia].map(([dia, horas]): Linha => ({ forte: dia, texto: `${maiuscula(horas.join(', '))}.` })) },
      {
        titulo: 'Ajustes',
        linhas: ajustes.map((x): Linha => ({ forte: x.dia, texto: emFrases(nomes.nomeDe(AJUSTE, x.tipo), x.minutos ? `${x.minutos} min` : '') })),
        nota: 'O motivo de cada ajuste está na loja. Se quiser, peça para ver.',
      },
      { titulo: 'Afastamentos', linhas: afastamentos.map((x): Linha => ({ forte: x.dia, texto: `${x.dias} ${Number(x.dias) === 1 ? 'dia' : 'dias'}. O Regem não guarda o motivo.` })) },
    ),
    ...secao('Recibos de pagamento', {
      chave: 'recibos',
      linhas: recibos.map((x): Linha => ({
        forte: x.dia, texto: emFrases(`Recebeu ${dinheiro(Number(x.liquido_centavos ?? 0) / 100)}`, `Total ${dinheiro(Number(x.bruto_centavos ?? 0) / 100)}, INSS ${dinheiro(Number(x.inss_centavos ?? 0) / 100)}`, `Pago em ${x.paga}`),
      })),
    }, {
      chave: 'comprovantes', linhas: Number(c.comprovantes) ? [{ forte: 'Rescisão', texto: 'O comprovante do pagamento está guardado na loja. Para ver, peça lá.' }] : [],
    }),
    ...secao('Escala', {
      chave: 'escalas', linhas: escala.map((x): Linha => ({ forte: x.dia, texto: `${comVirgula(x.turno, x.de && x.ate && `das ${x.de} às ${x.ate}`) || 'Na escala'}.` })),
      nota: 'Só os seus dias. O nome dos colegas não aparece.',
    }),
    ...secao('Fotos do ponto', { chave: 'fotos', fotos: fotos.map((x) => ({ quando: x.quando, endereco: String(x.endereco) })) }),
    ...secao(
      'Exames',
      { chave: 'exames', linhas: saude.exames },
      { linhas: [{ texto: `${saude.exames.length ? 'O papel de cada um está' : 'O Regem não guarda. Estão'} com ${o.contador ?? 'a contabilidade da loja'}: peça lá.` }] },
      { titulo: 'Horário pedido à clínica', linhas: saude.pedidos },
      { titulo: 'Mudança de função', linhas: saude.mudancas },
    ),
    ...secao(
      'Treinos e equipamento de proteção',
      { chave: 'treinos', titulo: 'Treinos', linhas: [...saude.treinos, ...cozinha.cursos, ...doSalao] },
      { chave: 'entregas', titulo: 'Equipamento que você recebeu', linhas: saude.entregas },
      { linhas: saude.fotos ? [{ texto: 'A foto do papel que você assinou também está guardada. Para conferir, peça na loja.' }] : [] },
      { chave: 'nomeacoes', titulo: 'Prevenção de acidentes', linhas: saude.nomeacoes },
    ),
    ...secao('Cozinha', { titulo: 'O que foi mandado para você', linhas: cozinha.mandados }, { titulo: 'Dias fora da comida', linhas: cozinha.fora }),
    ...secao('Acidentes de trabalho', { chave: 'acidentes', linhas: saude.acidentes, nota: 'O que o médico escreveu não está aqui: o Regem não guarda.' }),
  ];
}
