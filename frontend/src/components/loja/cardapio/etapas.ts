// ETAPAS DO CHECKOUT (docs/templates-cardapio/00-base-cardapio.md §5) — funções puras, sem React.
// O checkout deixou de ser uma tela só: Sacola → Entrega → (Dados) → Pagamento, ou Sacola → Revisar
// no pedido expresso do Regem Fluxo. `falta()` diz, na ordem em que os campos aparecem, o que
// impede de avançar. As regras são as MESMAS do checkout de uma tela (o que antes só desabilitava
// o botão sem dizer por quê); `submitPedido()` e o servidor continuam conferindo tudo de novo.

import { cnpjComLetras } from '@/lib/br';
import { FALTA_SO_PARA_RETIRAR } from './bebida-so-retirada';
import { faltaNoEndereco } from './endereco-da-entrega';
import { dadosNaEntrega, type TemplateChave } from './tipos-template';
import { faltaNoTroco } from './troco-do-pedido';

export type Etapa = 'sacola' | 'entrega' | 'dados' | 'pagamento' | 'revisar';
export type Falta = { campo: string; mensagem: string } | null;

export type ContextoEtapas = {
  template: TemplateChave;
  /** QR de mesa de verdade (`modo === 'mesa'` e `?mesa=`): só a Sacola, envio direto. */
  mesaDireta: boolean;
  isServico: boolean;
  isIndustria: boolean;
  /** Regem Fluxo, cliente reconhecido com tudo preenchido e sem ter tocado em "Trocar". */
  expresso: boolean;
};

export function etapasAtivas(c: ContextoEtapas): Etapa[] {
  if (c.mesaDireta) return ['sacola'];
  if (c.expresso) return ['sacola', 'revisar'];
  const e: Etapa[] = dadosNaEntrega(c.template) ? ['sacola', 'entrega', 'pagamento'] : ['sacola', 'entrega', 'dados', 'pagamento'];
  // Indústria pede orçamento: não há pagamento.
  return c.isIndustria ? e.filter((x) => x !== 'pagamento') : e;
}

export function tituloEtapa(e: Etapa, c: { template: TemplateChave; isServico: boolean; tipo: string }): string {
  if (e === 'sacola') return 'Sua sacola';
  if (e === 'revisar') return 'Revisar e pedir';
  if (e === 'dados') return 'Seus dados';
  if (e === 'pagamento') return 'Pagamento';
  if (c.isServico) return 'Atendimento';
  if (dadosNaEntrega(c.template)) return c.tipo === 'retirada' ? 'Retirada e contato' : 'Entrega e contato';
  return c.tipo === 'retirada' ? 'Retirada' : 'Entrega';
}

const soDigitos = (v: unknown) => String(v ?? '').replace(/\D/g, '');

export type EstadoFalta = {
  template: TemplateChave;
  qtdItens: number;
  chk: any;
  mesaDireta: boolean;
  isServico: boolean;
  isIndustria: boolean;
  /** Frete pelo PONTO (distância ou área desenhada no mapa — precisa de localização) em vez de bairro. */
  areaRaio: boolean;
  /**
   * O endereço está fora da área — o pedido não sai: no modo distância, além da maior faixa (`foraDaAreaDoRaio`); no modo
   * mapa, fora de todas as áreas no ar (`{ mapa: true }`, mig 425).
   */
  foraDaArea?: { km: number; ateKm: number } | { mapa: true } | null;
  /** Modo mapa: a área do endereço tem pedido mínimo e os itens ainda não chegam nele. */
  minimoDaArea?: { minimo: number } | null;
  /**
   * A rua não foi achada no mapa do navegador (ou o ponto achado pela rua caiu fora da área) e o servidor conferiu a entrega
   * pelo BAIRRO (C8, 22/12/2026): vale como a localização. `peloBairro` = a rua não está no mapa — o ponto de referência é
   * obrigatório (o `REFERENCIA_OBRIGATORIA` do servidor).
   */
  entregaPeloBairro?: { peloBairro: boolean } | null;
  /** O checkout mostra a saída pelo bairro (`pedeBairro`): a mensagem diz as duas saídas. */
  pedeBairro?: boolean;
  temBairros: boolean;
  /** Loja fechada e este pedido não pode ser agendado: nada sai. */
  fechadaSemAgenda: boolean;
  /** Texto do horário da loja ("Abre às 18:00"), para a mensagem. */
  horarioLabel?: string | null;
  /** Pedidos pausados no painel (mig 392): o `horarioLabel` já diz "Pedidos pausados até 21:40". */
  pausada?: boolean;
  /** O pedido exige data e hora (serviços, encomenda escolhida, loja fechada com encomenda). */
  precisaAgendar: boolean;
  /** O tipo escolhido está disponível agora (ou o pedido é agendado). */
  tipoDisponivel: boolean;
  /** Quantos itens da sacola só saem para retirar (a bebida alcoólica, na loja que escolheu isso). */
  soParaRetirar?: number;
  pagamentos: string[];
  formasCartao: string[];
  /** Nada a pagar (o prêmio da fidelidade cobriu o pedido — ERR-1978): a forma de pagamento não é pedida. */
  nadaAPagar?: boolean;
  /** O que o cliente paga na porta, para conferir a nota do troco; `null` = ainda não dá para dizer (frete a calcular, sinal). */
  aPagarNaPorta?: number | null;
};

const umaCasa = (n: number) => (Math.round(n * 10) / 10).toLocaleString('pt-BR', { maximumFractionDigits: 1 });

/**
 * Modo distância: o endereço está além da MAIOR faixa cadastrada? (ERR-470 — o pedido a ~119 km com frete R$ 0 saiu e foi
 * pago no Pix.) A mesma regra do servidor (`backend/src/modules/cardapio/area-de-entrega.ts`), que recusa o pedido de
 * qualquer jeito; aqui a tela diz antes. Sem faixa válida ou sem distância: null (a tela já pede a localização).
 */
export function foraDaAreaDoRaio(raios: unknown, km: number | null | undefined): { km: number; ateKm: number } | null {
  if (km == null || !Number.isFinite(km)) return null;
  const kms = (Array.isArray(raios) ? raios : []).map((r: any) => Number(r?.ateKm)).filter((n) => Number.isFinite(n) && n > 0);
  if (!kms.length) return null;
  const ateKm = Math.max(...kms);
  return km > ateKm ? { km, ateKm } : null;
}

/** A busca da rua no mapa do navegador: a rua, o número e a cidade da loja (C8: a mesma chave diz se ESTA rua já foi procurada). */
export function consultaDaRua(rua: unknown, numero: unknown, cidade: unknown): string {
  const r = String(rua ?? '').trim();
  if (!r) return '';
  return [r, String(numero ?? '').trim(), String(cidade ?? '').trim(), 'Brasil'].filter(Boolean).join(', ');
}

/** A chave da conferência pelo bairro: a resposta só vale para a rua, o número e o bairro que a pediram (V64). */
export function chaveDoBairro(rua: unknown, numero: unknown, bairro: unknown): string {
  return [rua, numero, bairro].map((v) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase()).join('|');
}

/**
 * C8 (22/12/2026): o checkout oferece o BAIRRO quando a rua procurada no mapa do navegador não foi achada, ou quando o ponto
 * achado pela rua (procurada sem o bairro — pode ser a rua de mesmo nome noutro lugar) caiu fora da área. O ponto do GPS e o
 * do endereço salvo nunca abrem a saída: são da casa.
 */
export function pedeBairro(p: {
  entrega: boolean;
  precisaPonto: boolean;
  temPonto: boolean;
  pontoPelaRua: boolean;
  foraPeloPonto: boolean;
  ruaProcurada: boolean;
}): boolean {
  if (!p.entrega || !p.precisaPonto) return false;
  if (!p.temPonto) return p.ruaProcurada;
  return p.pontoPelaRua && p.foraPeloPonto;
}

function faltaDados(s: EstadoFalta): Falta {
  if (s.mesaDireta) return null;
  if (!String(s.chk.nome ?? '').trim()) return { campo: 'nome', mensagem: 'Informe seu nome' };
  if (soDigitos(s.chk.telefone).length < 10) return { campo: 'telefone', mensagem: 'Informe seu WhatsApp com DDD' };
  return null;
}

function faltaEntrega(s: EstadoFalta): Falta {
  const c = s.chk;
  if (!s.isServico) {
    if (!s.tipoDisponivel) {
      return { campo: 'tipo', mensagem: c.tipo === 'entrega' ? 'Entrega indisponível agora' : 'Retirada indisponível agora' };
    }
    if (c.tipo === 'entrega') {
      if (s.soParaRetirar) return { campo: 'tipo', mensagem: FALTA_SO_PARA_RETIRAR };
      if (!s.areaRaio && !c.bairroId) {
        return { campo: 'bairroId', mensagem: s.temBairros ? 'Escolha o bairro' : 'Esta loja ainda não tem área de entrega' };
      }
      // A rua escrita e o número (ou o complemento, na casa sem número): a mesma regra do servidor (ERR-2008).
      const endereco = faltaNoEndereco(c);
      if (endereco) return endereco;
      if (s.areaRaio && !(c.lat && c.lng) && !s.entregaPeloBairro) {
        if (s.pedeBairro)
          return {
            campo: String(c.bairroDito ?? '').trim() ? 'localizacao' : 'bairroDito',
            mensagem: 'Use sua localização ou informe o bairro',
          };
        return { campo: 'localizacao', mensagem: 'Use sua localização para calcular o frete' };
      }
      // O ponto achado pela rua (procurada sem o bairro) caiu fora: pode ser a rua de mesmo nome noutro lugar (C8).
      if (s.areaRaio && s.foraDaArea && s.pedeBairro && !String(c.bairroDito ?? '').trim())
        return { campo: 'bairroDito', mensagem: 'Esse endereço apareceu fora da nossa área: se não for aí, informe o bairro ou use sua localização' };
      if (s.areaRaio && s.foraDaArea) {
        if ('mapa' in s.foraDaArea) return { campo: 'localizacao', mensagem: 'Não entregamos nesse endereço: ele fica fora da nossa área de entrega' };
        return {
          campo: 'localizacao',
          mensagem: `Não entregamos nesse endereço: ele fica a ~${umaCasa(s.foraDaArea.km)} km, e a entrega vai até ${umaCasa(s.foraDaArea.ateKm)} km`,
        };
      }
      if (s.minimoDaArea) {
        const reais = s.minimoDaArea.minimo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        return { campo: 'localizacao', mensagem: `Para este endereço, o pedido mínimo é ${reais} em itens` };
      }
      // A rua fora do mapa, entregue pelo bairro: sem o ponto da casa, o entregador precisa da referência (a regra do servidor).
      if (s.entregaPeloBairro?.peloBairro && !String(c.referencia ?? '').trim())
        return { campo: 'referencia', mensagem: 'Informe um ponto de referência para o entregador achar a casa' };
    }
  }
  if (s.precisaAgendar && !c.agendamento) {
    return { campo: 'agendamento', mensagem: s.isServico ? 'Escolha o dia e a hora' : 'Agende o horário do pedido' };
  }
  return null; // o CNPJ da indústria é opcional no servidor: a etapa não o exige
}

function faltaPagamento(s: EstadoFalta): Falta {
  const c = s.chk;
  if (!s.nadaAPagar) {
    if (!s.isIndustria && s.pagamentos.length > 0 && !c.forma) return { campo: 'forma', mensagem: 'Escolha como vai pagar' };
    if (c.forma === 'cartao' && s.formasCartao.length > 0 && !c.bandeira) return { campo: 'bandeira', mensagem: 'Escolha o cartão' };
    // Em dinheiro: a nota do troco, ou "Não preciso de troco" (ERR-2187).
    const troco = s.isIndustria ? null : faltaNoTroco({ forma: c.forma, troco: c.troco, semTroco: c.semTroco, aPagar: s.aPagarNaPorta });
    if (troco) return { campo: 'troco', mensagem: troco };
  }
  // O CNPJ com letras (alfanumérico) que confere: a nota fiscal ainda não sai com ele — o servidor recusa pela mesma regra
  // (`cnpjComLetras`) e com o mesmo motivo. Letra que não forma esse CNPJ segue para a conferência dos números, como lá.
  if (c.cupomFiscal && cnpjComLetras(String(c.cpf ?? ''))) return { campo: 'cpf', mensagem: 'A nota ainda não sai com CNPJ com letras: informe o CPF' };
  if (c.cupomFiscal && ![11, 14].includes(soDigitos(c.cpf).length)) return { campo: 'cpf', mensagem: 'Confira o CPF ou CNPJ' };
  return null;
}

/** O que falta para sair desta etapa, ou `null`. `campo` é o `data-campo` para rolar e focar. */
export function falta(etapa: Etapa, s: EstadoFalta): Falta {
  if (etapa === 'sacola') {
    if (!s.qtdItens) return { campo: '', mensagem: 'Sua sacola está vazia' };
    if (s.fechadaSemAgenda)
      return {
        campo: '',
        mensagem: s.pausada && s.horarioLabel ? s.horarioLabel : s.horarioLabel ? `Loja fechada · ${s.horarioLabel}` : 'Loja fechada',
      };
    return null;
  }
  if (etapa === 'entrega') return faltaEntrega(s) ?? (dadosNaEntrega(s.template) ? faltaDados(s) : null);
  if (etapa === 'dados') return faltaDados(s);
  if (etapa === 'pagamento') return faltaPagamento(s);
  // Revisar (pedido expresso): tudo de uma vez.
  return faltaEntrega(s) ?? faltaDados(s) ?? faltaPagamento(s);
}

/** A primeira pendência de todo o caminho (para o botão final e para sair do expresso). */
export function faltaNoPedido(etapas: Etapa[], s: EstadoFalta): { etapa: Etapa; falta: NonNullable<Falta> } | null {
  for (const e of etapas) {
    const f = falta(e, s);
    if (f) return { etapa: e, falta: f };
  }
  return null;
}

/** O rótulo do botão do rodapé quando nada falta. */
export function rotuloAvancar(p: {
  etapa: Etapa;
  proxima: Etapa | null;
  mesaDireta: boolean;
  isServico: boolean;
  isIndustria: boolean;
  agendado: boolean;
  tipo: string;
  tituloProxima?: string;
}): string {
  if (p.proxima) {
    if (p.etapa === 'sacola') return p.proxima === 'revisar' ? 'Revisar e pedir' : 'Continuar';
    return `Ir para ${String(p.tituloProxima ?? '').toLowerCase()}`;
  }
  if (p.mesaDireta) return 'Enviar pedido';
  if (p.isIndustria) return 'Solicitar orçamento';
  if (p.isServico) return 'Confirmar agendamento';
  if (p.agendado) return 'Agendar pedido';
  return p.tipo === 'entrega' ? 'Fazer pedido' : 'Confirmar pedido';
}
