import { somarDias } from '../../../common/data';
import { EscalaRegrasDaLojaService } from '../../escala/escala-regras-da-loja.service';
import { EscalaService } from '../../escala/escala.service';
import { prazosDasPessoasDisponivel } from '../../prazos-pessoas/prazos-pessoas.comum';
import { PrazosPessoasService } from '../../prazos-pessoas/prazos-pessoas.service';
import { saudeESegurancaDisponivel } from '../../saude-trabalho/saude-trabalho.comum';
import { SaudeTrabalhoService } from '../../saude-trabalho/saude-trabalho.service';
import { completar, diaDe, naData, plural, se, type ContextoDoQuadro, type LeitorDaArea, type Parte } from './quadro.comum';

// Só contagens. O nome de quem está com prazo, exame ou acidente e o motivo de um afastamento ficam na tela de cada peça, com a régua dela.

const TELA = '/escala';
const VAZIO = completar('Nenhum turno na escala das próximas duas semanas', 'Montar a escala', TELA);

const proximaSegunda = (hoje: string): string => somarDias(hoje, 7 - ((new Date(`${hoje}T12:00:00Z`).getUTCDay() + 6) % 7));

/** Escalas: quem trabalha hoje e os turnos sem gente dos próximos 7 dias. */
async function daEscala(c: ContextoDoQuadro): Promise<Parte> {
  const turnos: any[] = await c.achar(EscalaService).periodo(c.tenantId, c.hoje, somarDias(c.hoje, 13), c.unidade);
  if (!turnos.length) return { falta: VAZIO };
  const ate = somarDias(c.hoje, 6);
  const vagos = turnos.filter((t) => !t.colaboradorId && diaDe(t.data) <= ate).length;
  const hoje = new Set(turnos.filter((t) => t.colaboradorId && diaDe(t.data) === c.hoje).map((t) => t.colaboradorId)).size;
  return {
    pede: se(vagos, `${plural(vagos, 'turno sem gente', 'turnos sem gente')} nos próximos 7 dias`),
    fatos: [hoje ? `${plural(hoje, 'pessoa', 'pessoas')} na escala de hoje` : 'Ninguém na escala de hoje'],
    datas: [naData(c, proximaSegunda(c.hoje), 'começa a próxima semana')],
  };
}

/** A conferência da Escala, loja por loja: quem passa do limite de horas da semana. */
async function dasHoras(c: ContextoDoQuadro): Promise<Parte> {
  const regras = c.achar(EscalaRegrasDaLojaService);
  const acima = new Set<string>();
  for (const loja of c.lojas) {
    const r = await regras.conferir(c.tenantId, loja.id, c.hoje, somarDias(c.hoje, 6));
    for (const p of r.lei) if (p.violacoes.some((v) => v.regra === 'horas_semana')) acima.add(p.colaboradorId);
  }
  return { pede: se(acima.size, `${plural(acima.size, 'pessoa', 'pessoas')} acima do limite de horas da semana`) };
}

/** Prazos e sindicato: o que passou do dia seguro e o próximo prazo. */
async function dosPrazos(c: ContextoDoQuadro): Promise<Parte> {
  const r = await c.achar(PrazosPessoasService).lista(c.user, c.unidade, {}, c.agora);
  const passou = r.contagem.passou;
  const dias = r.linhas.map((l) => (l.seguro ?? l.data)?.dia).filter((d): d is string => !!d);
  return {
    pede: se(passou, `${plural(passou, 'prazo da equipe passou', 'prazos da equipe passaram')} do dia seguro`),
    datas: dias.map((d) => naData(c, d, 'próximo prazo da equipe')),
  };
}

/** Saúde e segurança: quantas coisas pedem a pessoa, sem dizer quais. */
async function daSaude(c: ContextoDoQuadro): Promise<Parte> {
  const r = await c.achar(SaudeTrabalhoService).lista(c.user, c.unidade, {}, c.agora);
  const n = r.pede.length;
  return { pede: se(n, `${plural(n, 'item pede', 'itens pedem')} você em Saúde e segurança`) };
}

export const PESSOAS: LeitorDaArea = {
  area: 'Pessoas', href: TELA, vazio: VAZIO,
  fontes: [
    { chave: 'escalas', ler: daEscala },
    { chave: 'escalas', ler: dasHoras },
    { chave: 'ponto_gerencial', ligada: prazosDasPessoasDisponivel, ler: dosPrazos },
    { chave: 'ponto_gerencial', ligada: saudeESegurancaDisponivel, ler: daSaude },
  ],
};
