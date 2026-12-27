import { sql } from 'drizzle-orm';
import { decifrar } from '../../common/cifra-segredo';
import { fusoValido } from '../../common/dia-util';
import type { DocumentoMontado } from '../contrato/textos/comum';
import { cpfComMascara, telefoneComMascara } from '../contrato/textos/comum';
import { lerOQueEDela } from '../saude-trabalho/o-que-e-dela';
import { linhas } from './a-pessoa';
import { Bloco, Linha, Secao, campos, cepComTraco, comVirgula, dinheiro, emFrases, limpo, maiuscula, naHora, noDia, secao, soODia } from './copia-blocos';
import type { Executor } from './dados.comum';
import * as nomes from './nomes-da-ficha';
import { CONTRATO_ASSINADO } from './o-que-tem';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE VAI NA CÓPIA DE QUEM TRABALHA OU TRABALHOU NA LOJA (CD1): o cadastro, o contrato, o ponto, os recibos, a escala (só a parte dela), as fotos
// do ponto e o que a saúde e segurança anotou (o dia do exame, os treinos e o equipamento). O papel do exame não está aqui porque o Regem não
// guarda. O nome de colega não aparece: a escala sai pela alocação dela, e o motivo que a loja escreveu num ajuste do ponto (que pode citar
// outra pessoa) fica de fora, com o aviso de que ele existe.

const VINCULO: Readonly<Record<string, string>> = { clt: 'CLT', horista: 'Horista', diarista: 'Diarista', pj: 'Pessoa jurídica', autonomo: 'Autônomo', intermitente: 'Intermitente', mei: 'MEI' };
const MARCACAO: Readonly<Record<string, string>> = { entrada: 'entrada', saida: 'saída', intervalo_inicio: 'saída para o intervalo', intervalo_fim: 'volta do intervalo' };
const AJUSTE: Readonly<Record<string, string>> = { abono: 'Abono', atestado: 'Atestado', justificativa: 'Justificativa', desconsideracao: 'Marcação que não valeu' };
const CHAVE_PIX: Readonly<Record<string, string>> = { cpf: 'CPF', celular: 'celular', email: 'e-mail', aleatoria: 'aleatória' };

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

/** Tudo o que a loja tem de quem trabalha ou trabalhou nela. Pessoa que não existe mais: `null`. `contador`: com quem estão os papéis dos exames. */
export async function lerACopiaDaEquipe(ex: Executor, tenantId: string, colaboradorId: string, o: { fuso: string | null; contador: string | null }): Promise<Secao[] | null> {
  const z = fusoValido(o.fuso);
  const dela = sql`tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid`;
  const ler = async (consulta: ReturnType<typeof sql>): Promise<any[]> => linhas(await ex.execute(consulta));

  const [c] = await ler(sql`
    select c.nome, c.telefone, c.email, c.matricula, c.vinculo::text as vinculo, ${noDia('c.created_at', z)} as desde, ${soODia('c.desligamento_data')} as saiu, f.nome as funcao, u.nome as loja,
           d.cpf, d.pis, d.sexo, ${soODia('d.data_nascimento')} as nascimento, d.nome_civil, d.nome_social, d.raca_cor, d.grau_instr, d.estado_civil, d.end_cep, d.end_logradouro, d.end_numero,
           d.end_complemento, d.end_bairro, d.end_cidade, d.end_uf, d.deficiencia, d.dependentes, d.pix_tipo, d.pix_chave_cifrada,
           (select count(*)::int from admissao_documento x join admissao a on a.id = x.admissao_id and a.tenant_id = x.tenant_id
             where a.tenant_id = c.tenant_id and a.colaborador_id = c.id and x.substituido_em is null) as documentos
      from colaborador c
      left join funcao f on f.id = c.funcao_id and f.tenant_id = c.tenant_id
      left join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
      left join colaborador_dados_pessoais d on d.colaborador_id = c.id and d.tenant_id = c.tenant_id
     where c.id = ${colaboradorId}::uuid and c.tenant_id = ${tenantId}::uuid`);
  if (!c) return null;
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
  const saude = await lerOQueEDela(ex, tenantId, colaboradorId, o.fuso);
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
      { chave: 'contratos', titulo: 'O que você assinou', linhas: contratos.map((x): Linha => ({ forte: x.tipo === 'termo_imagem' ? 'Termo de imagem e voz' : 'Contrato e documentos', texto: `Em ${x.dia}.` })) },
      ...contratos.flatMap((x) => osDocumentos(x.conteudo)),
    ),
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
      { chave: 'treinos', titulo: 'Treinos', linhas: saude.treinos },
      { chave: 'entregas', titulo: 'Equipamento que você recebeu', linhas: saude.entregas },
      { linhas: saude.fotos ? [{ texto: 'A foto do papel que você assinou também está guardada. Para conferir, peça na loja.' }] : [] },
    ),
  ];
}
