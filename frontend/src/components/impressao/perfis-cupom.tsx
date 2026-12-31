'use client';

import { useId, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, Eye, GripVertical, Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { api } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { foraDeUso } from '@/components/equipamentos/equipamento';
import { direitaVaiEmbaixo, juntarNaLinhaDeCima, type LinhaDaPrevia } from '@/lib/previa-agrupada';
import { AVISO_NAO_FISCAL, ehAvisoNaoFiscal } from '@/lib/aviso-nao-fiscal';
import { copiaDoPerfil } from '@/lib/copia-do-perfil';
import {
  FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, Situacoes, TituloLista, Vazio, distintos, semAcento, texto2, type Situacao,
} from '@/components/ui/lista';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Régua de tamanhos REAIS da térmica (a impressora só amplia em passos inteiros; não há pt livre).
// Combina a fonte pequena embutida (Font B = `mini`) com a ampliação (`escala`). `pt` é aproximado
// (rótulo); `px` é o tamanho na prévia.
const NIVEIS_FONTE = [
  { i: 0, label: 'Pequena', pt: 9, mini: true, escala: 1, px: 11 },
  { i: 1, label: 'Normal', pt: 12, mini: false, escala: 1, px: 13 },
  { i: 2, label: 'Média', pt: 18, mini: true, escala: 2, px: 18 },
  { i: 3, label: 'Grande', pt: 24, mini: false, escala: 2, px: 24 },
  { i: 4, label: 'Enorme', pt: 36, mini: false, escala: 3, px: 34 },
];
// O CUPOM INTEIRO MAIOR (pedido do dono, 16/11/2026): cada linha sobe estes passos da régua acima — a mesma conta do
// servidor (`cupom-perfis.ts › subirNivelDaFonte`). Ausente = o padrão do Regem para o perfil (vem do servidor).
const AUMENTOS = [
  { n: 0, label: 'Como os campos estão' },
  { n: 1, label: 'Um passo maior (~+40%)' },
  { n: 2, label: 'Dois passos maiores (até o dobro)' },
];
const aumentoDe = (p: any): number => {
  const n = Number(p?.aumento);
  return Number.isFinite(n) ? Math.max(0, Math.min(2, Math.floor(n))) : 0;
};
/** O degrau na prévia com o aumento: até o Grande; o que já é Grande ou maior fica como está (como no servidor). */
const comAumento = (nivel: number, aumento: number) => (nivel >= 3 ? nivel : Math.min(3, nivel + aumento));

// Índice do nível a partir do campo (aceita o legado tamanho='grande' == 2×).
function nivelDe(c: any): number {
  const mag = c?.escala >= 3 ? 3 : c?.escala >= 2 ? 2 : c?.tamanho === 'grande' ? 2 : 1;
  const mini = !!c?.mini;
  const m = NIVEIS_FONTE.find((n) => n.mini === mini && n.escala === mag);
  return m ? m.i : mag >= 3 ? 4 : mag === 2 ? (mini ? 2 : 3) : mini ? 0 : 1;
}

// Valores fictícios por campo, só para a prévia.
const CUPOM_MOCK: Record<string, string[]> = {
  senha: ['12 - DELIVERY'],
  tipoFiscal: ['*** NAO FISCAL ***'],
  nomeLoja: ['REGEM'],
  dataHora: ['02/08/2026 20:15'],
  ticket: ['Ticket #A1B2'],
  vendaBalcao: ['Venda balcao'],
  tipoPedido: ['DELIVERY'],
  operador: ['Operador: Ana'],
  // Adicionais e itens do combo em linha própria (estilo "Complementos"), uma escolha por linha (dono, 28/10/2026); a
  // observação no estilo dela.
  itens: ['2x X-Burger', '   + 2x Bacon', '   sem Cebola', '   OBS: bem passado', '1x Trio 08', '   + Batata média', '   + Coca-Cola lata', '1x Combo Smash', '   - 1x Batata frita', '   - 1x Refri lata'],
  subtotal: ['Subtotal: R$ 28,00'],
  desconto: ['Desconto: -R$ 2,00'],
  totalGeral: ['TOTAL: R$ 32,00'],
  pagamento: ['Pagamento: Dinheiro', 'Troco para R$ 50,00'],
  troco: ['Troco para R$ 50,00', 'LEVAR TROCO: R$ 18,00'],
  avisoFiscal: [AVISO_NAO_FISCAL],
  plataforma: ['iFood 4521'],
  pedidoRegem: ['PEDIDO #101'],
  cliente: ['Joao Silva'],
  endereco: ['Rua X, 123', 'Centro - Cidade', 'Ref: perto da praca'],
  observacao: ['OBS: interfone ruim, ligar ao chegar'],
  telefone: ['(11) 90000-0000'],
  taxaEntrega: ['Entrega: R$ 6,00'],
  cobrarCliente: ['COBRAR R$ 32,00'],
  bandeiras: ['Bandeira: Visa'],
  qrcode: ['[   QR CODE   ]'],
  documento: ['PEDIR DOCUMENTO COM FOTO.', 'Se for menor, não entregue a bebida.'],
  pacote: ['Contém trigo, ovos e leite', 'Produto para consumo imediato.', 'Se o lacre estiver rompido, não consuma.'],
  // campos de produção / totem / caixa
  origemPedido: ['Totem - autoatendimento'],
  mesa: ['MESA 4'],
  emitidoDe: ['Emitido: Salao 2'],
  tipoMovimento: ['*** SANGRIA ***'],
  valorMovimento: ['Valor: R$ 100,00'],
  motivo: ['Motivo: Feira - tomate e alface'],
  autorizadoPor: ['Autorizado por: Gerente'],
  atendente: ['Atendente: Ana'],
  destinoInsumos: ['Insumos: PERDA (saem do estoque)'],
  turno: ['Turno 1'],
  terminal: ['PDV Caixa 1'],
  aberturaValor: ['Abertura: R$ 150,00', 'Vendas: R$ 1.600,00'],
  totalPorForma: [
    'Dinheiro:', '  Esperado: R$ 500,00', '  Contado: R$ 490,00', '  Diferenca: -R$ 10,00',
    'Cartão:', '  Esperado: R$ 800,00', '  Contado: R$ 800,00', '  Diferenca: R$ 0,00',
    'Pix:', '  Esperado: R$ 300,00', '  NAO CONFERIDO',
  ],
  recebidosOutroDia: ['Pedidos de dias anteriores:', '2 recebidos - R$ 84,50'],
  sangriasTotal: ['Sangrias: -R$ 200,00', '  Diária de entregador: R$ 140,00 (2)', '  Feira: R$ 60,00 (1)'],
  suprimentosTotal: ['Suprimentos: +R$ 50,00'],
  esperado: ['Esperado contado: R$ 1.300,00'],
  informado: ['Contado: R$ 1.290,00'],
  diferenca: ['Diferenca: -R$ 10,00', 'Nao conferido: R$ 300,00'],
  assinatura: ['______________________'],
};

const GRUPOS: Record<string, string> = { cliente: 'Cliente', producao: 'Produção', caixa: 'Caixa' };
const grupoDe = (p: any) => GRUPOS[p.grupo] ?? 'Cliente';
const ehPseudo = (c: any) => c.key === '_espaco' || c.key === '_tracejado';
/** Os campos que se ligam em outra tela: o do pacote em Configurações › Cozinha e alimentos, e o de pedir documento em Cadastros › Cardápio. */
export interface LigadosFora {
  pacote: boolean;
  documento: boolean;
}
const ONDE_LIGA: Record<keyof LigadosFora, string> = { pacote: '(liga em Cozinha e alimentos)', documento: '(liga em Cardápio, na parte Bebida alcoólica)' };
const ligaFora = (key: string): key is keyof LigadosFora => key === 'pacote' || key === 'documento';
const ondeLiga = (key: string): string => (ligaFora(key) ? ONDE_LIGA[key] : '(sempre)');
const estaLigado = (key: string, ligados: LigadosFora): boolean => !ligaFora(key) || ligados[key];
const saiNoPapel = (c: any, ligados: LigadosFora): boolean => !!c.visivel && estaLigado(c.key, ligados);
const nomeDoCampo = (c: any) => (c.key === '_espaco' ? 'Linha em branco' : c.key === '_tracejado' ? 'Linha divisória' : c.label);
const ID_TITULO = 'perfis-titulo';

/** O perfil no formato que o servidor guarda. */
function camposParaSalvar(campos: any[]) {
  return campos.map((c) => {
    const n = NIVEIS_FONTE[nivelDe(c)];
    return {
      key: c.key, visivel: c.visivel, negrito: c.negrito, alinhamento: c.alinhamento,
      ...(n.escala >= 2 ? { escala: n.escala } : {}),
      ...(n.mini ? { mini: true } : {}),
      ...(c.comp ? { comp: c.comp } : {}),
      ...(c.obs ? { obs: c.obs } : {}),
      ...(c.agrupado ? { agrupado: true } : {}),
    };
  });
}
// Impressoras do perfil: só vai quando há alguma marcada — sem nenhuma, o perfil volta ao
// roteamento padrão (as impressoras de cupom).
const impressorasParaSalvar = (p: any) => (Array.isArray(p.impressoras) && p.impressoras.length ? { impressoras: p.impressoras } : {});
const padraoParaSalvar = (p: any) => ({
  campos: camposParaSalvar(p.campos),
  ...impressorasParaSalvar(p),
  ...(Number.isFinite(Number(p.aumento)) ? { aumento: aumentoDe(p) } : {}),
});
// Nos modelos de PRODUÇÃO, a impressora marcada recebe a via completa do pedido (uma via, o pedido inteiro); sem
// nenhuma, só saem as vias direcionadas pelos produtos e setores. Nos outros, sem nenhuma vale a impressora de cupom.
const ehProducao = (p: any) => p.grupo === 'producao';
const customParaSalvar = (p: any) => ({ id: p.id, nome: p.nome, descricao: p.descricao, grupo: p.grupo, ...padraoParaSalvar(p) });

// "Redefinir padrão" de um perfil do Regem: grava só as impressoras marcadas, sem campos — o servidor volta a usar o
// padrão do Regem (campos, ordem, tamanhos), inclusive quando o padrão mudar. Só a chave deste perfil vai (ERR-175).
async function redefinirPadrao(p: any) {
  await api.setDeliveryConfig({ cupomPerfis: { [p.id]: impressorasParaSalvar(p) } });
}

// Grava UM perfil. O padrão tem a sua chave no servidor, que mescla por perfil — os outros não
// são tocados. Os personalizados moram numa lista só (`_custom`): a tela manda só a OPERAÇÃO deste
// perfil (salvar ou excluir, pelo id) e o servidor a aplica sobre a lista ATUAL, travada (IMP-R6-08,
// rodada 6). Antes a tela relia a lista e mandava a lista inteira: duas abas devolviam o perfil da
// outra como era, e a lista lida antes de uma exclusão recriava o perfil excluído. O perfil editado
// que outra tela excluiu volta 409 (a gaveta fica aberta com o aviso).
async function gravarPerfil(p: any, excluir = false) {
  if (!p.custom) {
    await api.setDeliveryConfig({ cupomPerfis: { [p.id]: padraoParaSalvar(p) } });
    return;
  }
  await api.setDeliveryConfig({
    cupomPerfilPersonalizado: excluir ? { acao: 'excluir', id: p.id } : { acao: 'salvar', novo: !!p._novo, perfil: customParaSalvar(p) },
  });
}

// Impressoras e cupons → Perfis de cupom (mockup `mockups/regem-configuracoes.html`): o que cada
// cupom imprime, em que ordem e em quais impressoras. Lista dos perfis; a edição (campos, ordem,
// tamanho, impressoras) é na gaveta larga, com a prévia ao lado, e grava só o perfil editado.
export function PerfisCupom({
  perfis, catalogo, ligados, impressoras, pode, recarregar,
}: {
  perfis: any[];
  /** Todos os campos que um perfil personalizado pode puxar. */
  catalogo: { key: string; label: string; grupo: string }[];
  /** O que se liga em outra tela e está ligado nesta loja. A frase do pacote: ligada, e saindo na via (e não numa etiqueta à parte). */
  ligados: LigadosFora;
  /** `null` = a lista de impressoras não carregou: a tela conta as do perfil, sem dizer o nome. */
  impressoras: any[] | null;
  pode: boolean;
  recarregar: () => Promise<void>;
}) {
  const [busca, setBusca] = useState('');
  const [sit, setSit] = useState(-1);
  const [filtroGrupo, setFiltroGrupo] = useState('');
  const [editando, setEditando] = useState<any | null>(null);
  const [excluindo, setExcluindo] = useState<any | null>(null);
  const [duplicando, setDuplicando] = useState<string | null>(null);

  // Impressora marcada no perfil que não existe mais não conta: o servidor a ignora e o cupom
  // volta às impressoras de cupom padrão. Sem a lista (não carregou), vale o que está gravado.
  const nomesDe = (p: any): string[] => (p.impressoras ?? []).map((id: string) => impressoras?.find((i) => i.id === id)?.nome).filter(Boolean);
  const proprias = (p: any): number => (impressoras ? nomesDe(p).length : (p.impressoras ?? []).length);
  const SITUACOES: Situacao<any>[] = [
    { rotulo: 'Padrão', filtro: (p) => !p.custom },
    { rotulo: 'Personalizados', filtro: (p) => !!p.custom },
    { rotulo: 'Com impressora própria', filtro: (p) => proprias(p) > 0 },
    { rotulo: 'No roteamento padrão', filtro: (p) => proprias(p) === 0 },
  ];
  const b = semAcento(busca);
  const base = perfis.filter((p) => (!b || semAcento(`${p.nome} ${p.descricao ?? ''}`).includes(b)) && (!filtroGrupo || grupoDe(p) === filtroGrupo));
  const linhas = sit < 0 ? base : base.filter(SITUACOES[sit].filtro);
  const filtrando = !!(busca.trim() || filtroGrupo || sit >= 0);
  const limpar = () => { setBusca(''); setFiltroGrupo(''); setSit(-1); };

  const novoId = () => 'custom_' + Date.now().toString(36);
  const novo = () => setEditando({ id: novoId(), nome: '', descricao: 'Cupom personalizado', grupo: 'cliente', custom: true, campos: [], _novo: true });
  async function duplicar(p: any) {
    if (duplicando) return;
    setDuplicando(p.id);
    try {
      // A cópia leva os campos, as impressoras E o aumento do cupom inteiro (IMP-R6-09, `copia-do-perfil.ts`).
      const copia = copiaDoPerfil(p, novoId());
      await gravarPerfil(copia);
      toast.success(`"${p.nome}" duplicado — abra a cópia para ajustar.`);
      await recarregar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Erro ao duplicar');
    } finally {
      setDuplicando(null);
    }
  }

  return (
    <section className="space-y-3" aria-labelledby={ID_TITULO}>
      <TituloLista id={ID_TITULO} titulo="Perfis de cupom" total={perfis.length} mostrando={linhas.length} um="perfil" varios="perfis" extra="o que imprime, em que ordem e em quais impressoras">
        {pode && <Button type="button" onClick={novo}><Plus className="h-4 w-4" aria-hidden="true" /> Novo perfil</Button>}
      </TituloLista>
      <Situacoes base={base} opcoes={SITUACOES} valor={sit} aoMudar={setSit} />
      <Filtros>
        <FiltroBusca id="perfis-busca" valor={busca} aoMudar={setBusca} placeholder="Nome do perfil" />
        <FiltroSelect id="perfis-grupo" rotulo="Grupo" todos="Todos os grupos" opcoes={distintos(perfis, grupoDe)} valor={filtroGrupo} aoMudar={setFiltroGrupo} />
      </Filtros>

      {linhas.length === 0 ? (
        <Vazio aoLimpar={filtrando ? limpar : undefined}>Nenhum perfil de cupom.</Vazio>
      ) : (
        <ListaDados
          legenda="Perfis de cupom"
          linhas={linhas}
          chave={(p) => p.id}
          nome={(p) => p.nome}
          colunas={[
            { titulo: 'Perfil', celula: (p) => <NomeComApoio nome={p.nome} apoio={p.descricao}>{p.custom && <Selo tom="info">personalizado</Selo>}</NomeComApoio> },
            { titulo: 'Grupo', celula: grupoDe },
            {
              titulo: 'Impressoras',
              celula: (p) => {
                if (!proprias(p))
                  return <span className={`text-xs ${texto2}`}>{ehProducao(p) ? 'só as vias direcionadas' : 'impressoras de cupom padrão'}</span>;
                if (!impressoras) return <Selo>{proprias(p) === 1 ? '1 impressora' : `${proprias(p)} impressoras`}</Selo>;
                return <span className="inline-flex flex-wrap justify-end gap-1 xl:justify-start">{nomesDe(p).map((n) => <Selo key={n}>{n}</Selo>)}</span>;
              },
            },
            {
              titulo: 'Campos no cupom',
              celula: (p) => {
                const dados = p.campos.filter((c: any) => !ehPseudo(c));
                return <span className="whitespace-nowrap font-mono">{dados.filter((c: any) => saiNoPapel(c, ligados)).length} de {dados.length}</span>;
              },
            },
          ]}
          acoes={(p) =>
            pode
              ? [
                  { rotulo: 'Duplicar', icone: Copy, aoClicar: (x: any) => void duplicar(x), ocupada: () => duplicando !== null },
                  { rotulo: 'Editar', icone: Pencil, aoClicar: setEditando },
                  ...(p.custom ? [{ rotulo: 'Excluir', icone: Trash2, aoClicar: setExcluindo, tom: 'perigo' as const }] : []),
                ]
              : [{ rotulo: 'Ver', icone: Eye, aoClicar: setEditando }]
          }
        />
      )}
      {filtrando && linhas.length > 0 && (
        <p><Button type="button" variant="outline" size="sm" onClick={limpar}>Limpar filtros</Button></p>
      )}

      {editando && (
        <EditorPerfil perfil={editando} catalogo={catalogo} ligados={ligados} impressoras={impressoras ?? []} pode={pode} aoFechar={() => setEditando(null)}
          aoSalvar={async () => { setEditando(null); await recarregar(); }} />
      )}
      {excluindo && (
        <ExcluirPerfil
          perfil={excluindo}
          aoFechar={() => setExcluindo(null)}
          aoExcluir={async () => {
            setExcluindo(null);
            await recarregar();
            document.getElementById(ID_TITULO)?.focus(); // a linha (e o botão que abriu) saiu da lista
          }}
        />
      )}
    </section>
  );
}

const CONTROLE = 'h-10 rounded-md border border-input bg-card px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60';
const MARCA = 'inline-flex min-h-10 items-center gap-1.5 text-sm';
const BOTAO_ICONE =
  'grid h-10 w-10 flex-none place-items-center rounded-md border border-input bg-card text-secondary-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40';

function EditorPerfil({
  perfil, catalogo, ligados, impressoras, pode, aoFechar, aoSalvar,
}: { perfil: any; catalogo: { key: string; label: string }[]; ligados: LigadosFora; impressoras: any[]; pode: boolean; aoFechar: () => void; aoSalvar: () => void }) {
  const formId = useId();
  const [p, setP] = useState<any>(() => ({ ...perfil, campos: perfil.campos.map((c: any) => ({ ...c })), impressoras: [...(perfil.impressoras ?? [])] }));
  const [sujo, setSujo] = useState(false);
  const [saindo, setSaindo] = useState(false);
  const [redefinindo, setRedefinindo] = useState(false); // confirmação do "Redefinir padrão", no rodapé
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [arrastando, setArrastando] = useState<number | null>(null);
  const custom = !!p.custom;
  const novo = !!perfil._novo;
  const producao = ehProducao(p);

  const mudar = (fn: (x: any) => any) => { setP(fn); setSujo(true); setSaindo(false); setRedefinindo(false); };
  const mudarCampo = (idx: number, patch: any) => mudar((x) => ({ ...x, campos: x.campos.map((c: any, i: number) => (i === idx ? { ...c, ...patch } : c)) }));
  // Estilo da sublinha do campo "itens" (complementos/observação). Ao mexer pela 1ª vez, herda o
  // estilo do campo e aplica a mudança.
  const mudarSub = (idx: number, qual: 'comp' | 'obs', patch: any) =>
    mudar((x) => ({
      ...x,
      campos: x.campos.map((c: any, i: number) => (i === idx ? { ...c, [qual]: { ...(c[qual] ?? { negrito: c.negrito, escala: c.escala, mini: c.mini }), ...patch } } : c)),
    }));
  const mover = (de: number, para: number) =>
    mudar((x) => {
      if (para < 0 || para >= x.campos.length || de === para) return x;
      const cs = [...x.campos];
      const [item] = cs.splice(de, 1);
      cs.splice(para, 0, item);
      return { ...x, campos: cs };
    });
  const incluir = (campo: any) => mudar((x) => ({ ...x, campos: [...x.campos, campo] }));
  const incluirPseudo = (key: '_espaco' | '_tracejado') =>
    incluir({ key, label: key === '_espaco' ? 'Linha em branco' : 'Linha divisória', visivel: true, negrito: false, alinhamento: key === '_espaco' ? 'esquerda' : 'centro' });
  const incluirCampo = (key: string) => {
    const c = catalogo.find((x) => x.key === key);
    if (c) incluir({ key, label: c.label, visivel: true, negrito: false, alinhamento: 'esquerda' });
  };
  const remover = (idx: number) => mudar((x) => ({ ...x, campos: x.campos.filter((_: any, i: number) => i !== idx) }));
  const alternarImpressora = (id: string) => mudar((x) => ({ ...x, impressoras: x.impressoras.includes(id) ? x.impressoras.filter((y: string) => y !== id) : [...x.impressoras, id] }));
  const disponiveis = catalogo.filter((c) => !p.campos.some((x: any) => x.key === c.key));
  // Só impressora em uso; a que saiu de uso e ainda está marcada aparece para ser desmarcada.
  const impressorasDoPerfil = impressoras.filter((i: any) => !foraDeUso(i) || p.impressoras.includes(i.id));

  // Fechar com alteração pendente pede uma segunda confirmação, no rodapé da própria gaveta.
  const pedirFechar = () => (sujo && !saindo && !salvando ? setSaindo(true) : aoFechar());

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (salvando || !pode) return;
    if (custom && !String(p.nome).trim()) {
      setErro('Informe o nome do perfil.');
      document.getElementById('perfil-nome')?.focus();
      return;
    }
    setErro('');
    setSalvando(true);
    try {
      await gravarPerfil({ ...p, nome: String(p.nome).trim() });
      toast.success('Perfil de cupom salvo.');
      aoSalvar();
    } catch (err) {
      // O aviso de pendente continua: nada foi gravado.
      setErro(err instanceof Error ? err.message : 'Erro ao salvar');
      setSalvando(false);
    }
  }

  // Volta o perfil ao padrão do Regem: campos, ordem e tamanhos; as impressoras marcadas na tela continuam.
  async function confirmarPadrao() {
    if (salvando || !pode) return;
    setErro('');
    setSalvando(true);
    try {
      await redefinirPadrao(p);
      toast.success('Perfil de volta ao padrão do Regem.');
      aoSalvar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : 'Erro ao redefinir o padrão');
      setSalvando(false);
      setRedefinindo(false);
    }
  }

  // Com o campo "Troco" no cupom, o troco sai nele, não na linha do pagamento (como no servidor).
  const trocoProprio = p.campos.some((c: any) => c.key === 'troco' && c.visivel);
  const aumento = aumentoDe(p);
  const previa = (() => {
    // Cada linha guarda o texto cru + estilo; alinhamento e quebra ficam no CSS da prévia. O degrau já leva o aumento do
    // cupom inteiro (`comAumento`), como o servidor faz ao imprimir.
    const out: LinhaDaPrevia[] = [];
    let anteriorSimples = false; // o campo de cima ocupou uma linha só (o servidor só agrupa nesse caso)
    for (const c of p.campos) {
      if (!saiNoPapel(c, ligados)) continue;
      // O tipo do movimento é o próprio rótulo do perfil (SANGRIA, SUPRIMENTO, CANCELAMENTO…).
      const mock =
        c.key === '_espaco' ? [''] : c.key === '_tracejado' ? ['-'.repeat(24)]
          : c.key === 'pagamento' && trocoProprio ? CUPOM_MOCK.pagamento.slice(0, 1)
            : c.key === 'tipoMovimento' ? [`*** ${c.label} ***`]
              : CUPOM_MOCK[c.key] ?? [c.label];
      // Itens: complemento/observação podem ter estilo próprio (herdam o do campo se não tiverem).
      if (c.key === 'itens') {
        const proprio = { negrito: c.negrito, escala: c.escala, mini: c.mini };
        for (const t of mock) {
          const s = t.startsWith('   OBS:') ? c.obs ?? proprio : t.startsWith('   ') ? c.comp ?? proprio : proprio;
          out.push({ txt: t, bold: !!s.negrito, lvl: comAumento(nivelDe(s), aumento), align: c.alinhamento });
        }
        anteriorSimples = false;
        continue;
      }
      // Junto do de cima: divide a linha com o campo anterior (esquerda | direita) — com a regra do papel (IMP-R2-15):
      // a linha agrupada sai Normal e sem negrito, e o 3º campo agrupado em sequência sai na linha dele.
      const simples = mock.length === 1 && !String(mock[0]).startsWith('@QR:');
      // O aviso "NÃO É DOCUMENTO FISCAL" sai como no papel (`renderCupomPerfil`): sempre em negrito e na linha dele.
      const aviso = ehAvisoNaoFiscal(c.key);
      if (c.agrupado && simples && !aviso && juntarNaLinhaDeCima(out, mock[0], anteriorSimples)) {
        anteriorSimples = false;
        continue;
      }
      for (const t of mock) out.push({ txt: t, bold: c.negrito || aviso, lvl: comAumento(nivelDe(c), aumento), align: c.alinhamento });
      anteriorSimples = simples && !aviso;
    }
    return out;
  })();

  const seletorTamanho = (rotulo: string, nivel: number, aoMudar: (n: (typeof NIVEIS_FONTE)[number]) => void) => (
    <select aria-label={rotulo} title="Tamanho da fonte" value={nivel} onChange={(e) => aoMudar(NIVEIS_FONTE[Number(e.target.value)])} className={CONTROLE}>
      {NIVEIS_FONTE.map((n) => <option key={n.i} value={n.i}>{n.label} ({n.pt})</option>)}
    </select>
  );

  return (
    <Gaveta
      larga
      titulo={novo ? 'Novo perfil de cupom' : `${pode ? 'Editar' : 'Ver'} perfil — ${perfil.nome}`}
      aoFechar={pedirFechar}
      voltarPara={ID_TITULO}
      rodape={
        !pode ? (
          <Button type="button" variant="outline" onClick={aoFechar}>Fechar</Button>
        ) : redefinindo ? (
          <>
            <span role="alert" className="mr-auto self-center text-sm font-medium">
              Voltar ao padrão do Regem? Campos, ordem e tamanhos voltam ao padrão; as impressoras marcadas continuam.
            </span>
            <Button type="button" variant="outline" data-continuar onClick={() => setRedefinindo(false)} disabled={salvando}>Cancelar</Button>
            <Button type="button" onClick={confirmarPadrao} disabled={salvando}>{salvando ? 'Redefinindo…' : 'Redefinir padrão'}</Button>
          </>
        ) : saindo ? (
          <>
            <span role="alert" className="mr-auto self-center text-sm font-medium">Há alterações ainda não salvas neste perfil.</span>
            <Button type="button" variant="outline" data-continuar onClick={() => setSaindo(false)}>Continuar editando</Button>
            <Button type="button" variant="destructive" onClick={aoFechar}>Sair sem salvar</Button>
          </>
        ) : (
          <>
            <span role="status" className={`mr-auto self-center text-sm ${texto2}`}>{sujo ? 'alterações ainda não salvas' : 'nenhuma alteração'}</span>
            <Button type="button" variant="outline" onClick={pedirFechar} disabled={salvando}>Cancelar</Button>
            <Button type="submit" form={formId} disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar perfil'}</Button>
          </>
        )
      }
    >
      <form id={formId} onSubmit={salvar} noValidate className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)]">
        <fieldset disabled={!pode} className="min-w-0 space-y-4">
          <legend className="sr-only">Perfil de cupom</legend>
          {custom ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="perfil-nome">Nome do perfil</Label>
                <Input id="perfil-nome" data-foco-inicial value={p.nome} maxLength={40} onChange={(e) => mudar((x) => ({ ...x, nome: e.target.value }))} autoComplete="off" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="perfil-grupo">Grupo</Label>
                <Select id="perfil-grupo" value={p.grupo} onChange={(e) => mudar((x) => ({ ...x, grupo: e.target.value }))}>
                  {Object.entries(GRUPOS).map(([v, rotulo]) => <option key={v} value={v}>{rotulo}</option>)}
                </Select>
              </div>
            </div>
          ) : (
            <p className={`text-sm ${texto2}`}>{p.descricao ? `${String(p.descricao).replace(/\.\s*$/, '')}. ` : ''}Perfil padrão: o nome e o grupo não mudam.</p>
          )}

          {impressorasDoPerfil.length > 0 && (
            <div>
              <span className="text-sm font-medium">{producao ? 'Impressoras da via completa' : 'Impressoras deste cupom'}</span>
              <div className="mt-1 flex flex-wrap gap-1.5" role="group" aria-label={producao ? 'Impressoras da via completa' : 'Impressoras deste cupom'}>
                {impressorasDoPerfil.map((imp) => {
                  const marcada = p.impressoras.includes(imp.id);
                  const vias = imp.viasCliente ?? imp.vias;
                  return (
                    <button key={imp.id} type="button" aria-pressed={marcada} onClick={() => alternarImpressora(imp.id)}
                      className={`inline-flex min-h-10 items-center gap-1 rounded-md border px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        marcada ? 'border-foreground bg-foreground text-background' : 'border-input bg-card text-foreground hover:bg-secondary'
                      }`}>
                      {marcada && <span aria-hidden="true">✓</span>}
                      {imp.nome}
                      {foraDeUso(imp) ? <span className="text-xs font-normal">(fora de uso — desmarque)</span> : vias ? <span className="font-mono text-xs">({vias}×)</span> : null}
                    </button>
                  );
                })}
              </div>
              <p className={`mt-1 text-xs ${texto2}`}>
                {producao
                  ? 'Marque onde sai a via de produção completa: o pedido inteiro numa via só, para a cozinha e para colar na embalagem. Nenhuma marcada = só as vias direcionadas pelos produtos e setores. A impressora marcada aqui não recebe também a via direcionada.'
                  : 'Marque em quais impressoras este cupom sai. Nenhuma marcada = usa as impressoras de cupom padrão. As vias saem da configuração de cada impressora.'}
              </p>
            </div>
          )}

          <div>
            <label className="text-sm font-medium" htmlFor={`${formId}-aumento`}>Tamanho do cupom inteiro</label>
            <select
              id={`${formId}-aumento`}
              value={aumento}
              disabled={!pode}
              onChange={(e) => mudar((x) => ({ ...x, aumento: Number(e.target.value) }))}
              className={`mt-1 block w-full max-w-sm ${CONTROLE}`}
            >
              {AUMENTOS.map((a) => (
                <option key={a.n} value={a.n}>{a.label}</option>
              ))}
            </select>
            <p className={`mt-1 text-xs ${texto2}`}>
              Cada linha sobe estes passos da régua de tamanhos (Pequena, Normal, Média, Grande), até o Grande. A
              impressora térmica só aumenta a letra em passos: não há 30% ou 150% exatos. O que já é Grande ou maior fica como está.
            </p>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium">Campos do cupom, na ordem em que saem</span>
              {pode && !custom && !novo && (
                <Button type="button" variant="outline" size="sm" onClick={() => { setSaindo(false); setRedefinindo(true); }} disabled={salvando}>
                  <RotateCcw className="h-4 w-4" aria-hidden="true" /> Redefinir padrão
                </Button>
              )}
            </div>
            <p className={`text-xs ${texto2}`}>
              Suba e desça com as setas (ou arraste pela alça). O cabeçalho e o rodapé ficam na parte “Cabeçalho e rodapé”
              {producao ? ' e não saem na via de produção (o campo “Nome da loja” traz o cabeçalho, se você quiser).' : '.'}
            </p>
            {p.campos.length === 0 && <p className={`mt-2 rounded-md border border-dashed border-input px-3 py-4 text-center text-sm ${texto2}`}>Nenhum campo — adicione abaixo.</p>}
            <ol className="mt-2 space-y-1.5" aria-label="Campos do cupom">
              {p.campos.map((c: any, i: number) => {
                const nome = nomeDoCampo(c);
                const pseudo = ehPseudo(c);
                const podeRemover = custom || pseudo;
                return (
                  <li key={`${c.key}-${i}`} data-campo={c.key} onDragOver={(e) => e.preventDefault()}
                    onDrop={() => { if (arrastando !== null) mover(arrastando, i); setArrastando(null); }}
                    className={`rounded-md border px-2 py-1.5 ${pseudo ? 'border-dashed border-input' : 'border-border'} ${arrastando === i ? 'opacity-50' : ''}`}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span draggable={pode} onDragStart={() => setArrastando(i)} onDragEnd={() => setArrastando(null)} title="Arraste para reordenar" aria-hidden="true"
                        className={`hidden flex-none cursor-grab lg:inline-flex ${texto2}`}>
                        <GripVertical className="h-4 w-4" />
                      </span>
                      <span className={`min-w-[9rem] flex-1 text-sm ${pseudo ? `italic ${texto2}` : 'font-semibold'} ${saiNoPapel(c, ligados) ? '' : 'line-through decoration-1'}`}>
                        {pseudo ? `— ${nome.toLowerCase()} —` : nome}
                        {c.fixo && <span className={`ml-1 text-xs font-normal ${texto2}`}>{ondeLiga(c.key)}</span>}
                      </span>
                      {!pseudo && (
                        <>
                          <label className={MARCA}>
                            <input type="checkbox" className="h-5 w-5 accent-primary" checked={c.fixo ? saiNoPapel(c, ligados) : !!c.visivel} disabled={!!c.fixo} onChange={(e) => mudarCampo(i, { visivel: e.target.checked })} aria-label={`Mostrar ${nome} no cupom`} />
                            Mostrar
                          </label>
                          <label className={MARCA} title={ehAvisoNaoFiscal(c.key) ? 'O aviso de que não é documento fiscal sai sempre em negrito' : undefined}>
                            <input type="checkbox" className="h-5 w-5 accent-primary" checked={!!c.negrito || ehAvisoNaoFiscal(c.key)} disabled={ehAvisoNaoFiscal(c.key)} onChange={(e) => mudarCampo(i, { negrito: e.target.checked })} aria-label={`${nome} em negrito`} />
                            Negrito
                          </label>
                          <label className={MARCA} title={ehAvisoNaoFiscal(c.key) ? 'O aviso de que não é documento fiscal sai na linha dele' : 'Divide a linha com o campo de cima (esquerda | direita)'}>
                            <input type="checkbox" className="h-5 w-5 accent-primary" checked={!!c.agrupado && !ehAvisoNaoFiscal(c.key)} disabled={i === 0 || ehAvisoNaoFiscal(c.key)} onChange={(e) => mudarCampo(i, { agrupado: e.target.checked })} aria-label={`${nome} na mesma linha do campo de cima`} />
                            Junto do de cima
                          </label>
                          {seletorTamanho(`Tamanho da fonte de ${nome}`, nivelDe(c), (n) => mudarCampo(i, { mini: n.mini || undefined, escala: n.escala, tamanho: undefined }))}
                          <select aria-label={`Alinhamento de ${nome}`} title="Alinhamento" value={c.alinhamento} onChange={(e) => mudarCampo(i, { alinhamento: e.target.value })} className={CONTROLE}>
                            <option value="esquerda">Esquerda</option>
                            <option value="centro">Centro</option>
                            <option value="direita">Direita</option>
                          </select>
                        </>
                      )}
                      <span className="ml-auto flex gap-1">
                        <button type="button" className={BOTAO_ICONE} aria-label={`Subir ${nome}`} title="Subir" disabled={i === 0} onClick={() => mover(i, i - 1)}><ArrowUp className="h-4 w-4" aria-hidden="true" /></button>
                        <button type="button" className={BOTAO_ICONE} aria-label={`Descer ${nome}`} title="Descer" disabled={i === p.campos.length - 1} onClick={() => mover(i, i + 1)}><ArrowDown className="h-4 w-4" aria-hidden="true" /></button>
                        {podeRemover && (
                          <button type="button" className={BOTAO_ICONE} aria-label={`Tirar ${nome} do cupom`} title="Tirar do cupom" onClick={() => remover(i)}><X className="h-4 w-4" aria-hidden="true" /></button>
                        )}
                      </span>
                    </div>
                    {/* Itens: estilo próprio de complementos e observação (destaque na cozinha) */}
                    {c.key === 'itens' && (
                      <div className="mt-1.5 space-y-1 border-t border-border pt-1.5">
                        {(['comp', 'obs'] as const).map((qual) => {
                          const est = c[qual] ?? { negrito: c.negrito, escala: c.escala, mini: c.mini };
                          const sub = qual === 'comp' ? 'Complementos' : 'Observação';
                          return (
                            <div key={qual} className="flex flex-wrap items-center gap-x-3 gap-y-1 lg:pl-7">
                              <span className={`min-w-[9rem] flex-1 text-sm ${texto2}`}>{sub}</span>
                              <label className={MARCA}>
                                <input type="checkbox" className="h-5 w-5 accent-primary" checked={!!est.negrito} onChange={(e) => mudarSub(i, qual, { negrito: e.target.checked })} aria-label={`${sub} em negrito`} />
                                Negrito
                              </label>
                              {seletorTamanho(`Tamanho da fonte de ${sub.toLowerCase()}`, nivelDe(est), (n) => mudarSub(i, qual, { mini: n.mini || undefined, escala: n.escala }))}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
            {pode && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => incluirPseudo('_espaco')}><Plus className="h-4 w-4" aria-hidden="true" /> Linha em branco</Button>
                <Button type="button" variant="outline" size="sm" onClick={() => incluirPseudo('_tracejado')}><Plus className="h-4 w-4" aria-hidden="true" /> Linha divisória</Button>
                {custom && (
                  <select aria-label="Adicionar campo" value="" onChange={(e) => { if (e.target.value) incluirCampo(e.target.value); }} className={`${CONTROLE} h-11 min-w-0 flex-1`}>
                    <option value="">＋ Adicionar campo…</option>
                    {disponiveis.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                  </select>
                )}
              </div>
            )}
          </div>
          {erro && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium">{erro}</p>}
        </fieldset>

        {/* Prévia ao vivo — o papel da bobina: alinhamento por CSS e quebra de linha como no papel. */}
        <div className="min-w-0 lg:sticky lg:top-0">
          <p className="mb-1 font-display text-sm font-bold">Prévia</p>
          <div data-previa className="min-h-[240px] rounded-md border border-border bg-white p-3 font-mono text-[13px] leading-snug text-black">
            {previa.map((l, i) => {
              const estilo = { fontWeight: l.bold ? 700 : 400, fontSize: `${NIVEIS_FONTE[l.lvl]?.px ?? 13}px` };
              // A direita longa sai embaixo, inteira — como o papel (`direitaVaiEmbaixo`, ressalva do IMP-R2-15).
              if (l.dir !== undefined && direitaVaiEmbaixo(l.txt, l.dir))
                return (
                  <div key={i} style={estilo}>
                    <div className="whitespace-pre-wrap break-words">{l.txt}</div>
                    <div className="whitespace-pre-wrap break-words">{l.dir}</div>
                  </div>
                );
              if (l.dir !== undefined)
                return (
                  <div key={i} className="flex justify-between gap-3" style={estilo}>
                    <span className="whitespace-pre-wrap break-words">{l.txt}</span>
                    <span className="whitespace-pre-wrap break-words text-right">{l.dir}</span>
                  </div>
                );
              return (
                <div key={i} className="whitespace-pre-wrap break-words" style={{ ...estilo, textAlign: l.align === 'centro' ? 'center' : l.align === 'direita' ? 'right' : 'left' }}>
                  {l.txt || ' '}
                </div>
              );
            })}
            {previa.length === 0 && <div>—</div>}
          </div>
          <p className={`mt-1 text-xs ${texto2}`}>Dados de exemplo.</p>
        </div>
      </form>
    </Gaveta>
  );
}

function ExcluirPerfil({ perfil, aoFechar, aoExcluir }: { perfil: any; aoFechar: () => void; aoExcluir: () => void }) {
  const [apagando, setApagando] = useState(false);
  const [erro, setErro] = useState('');
  async function confirmar() {
    if (apagando) return;
    setErro('');
    setApagando(true);
    try {
      await gravarPerfil(perfil, true);
      toast.success('Perfil excluído.');
      aoExcluir();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao excluir');
      setApagando(false);
    }
  }
  return (
    <Dialogo alerta titulo="Excluir perfil de cupom" aoFechar={aoFechar} voltarPara={ID_TITULO}
      rodape={
        <>
          <Button type="button" variant="outline" data-foco-inicial onClick={aoFechar} disabled={apagando}>Cancelar</Button>
          <Button type="button" variant="destructive" onClick={confirmar} disabled={apagando}>{apagando ? 'Excluindo…' : 'Excluir perfil'}</Button>
        </>
      }>
      <div className="space-y-3 text-sm">
        <p>Excluir o perfil personalizado <b>{perfil.nome}</b>?</p>
        <p className="rounded-md border-l-4 border-destructive bg-destructive/10 px-3 py-2">O perfil sai da lista com os campos e as impressoras que estavam marcados nele. Não dá para desfazer.</p>
        {erro && <p role="alert" className="font-medium">{erro}</p>}
      </div>
    </Dialogo>
  );
}
