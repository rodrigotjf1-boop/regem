'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api, getColaboradorDaSessao, getUnidadeAtual } from '@/lib/api';
import { chaveDaIntencao, donoDaIntencao, liberarIntencao, respostaDecidiu, sessaoDoNavegador } from '@/lib/intencao-pendente';
import { uuid } from '@/lib/uuid';
import { dataParaEnviar, diaDoServidor } from '@/lib/dia-da-gaveta';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Gaveta } from '@/components/ui/sobreposto';
import { ImageUpload } from '@/components/ui/image-upload';
import { nomeDeApoio, nomeDeCompra } from '@/lib/produto-compra';
import { problemaNosNumeros, validadeDaLinha } from '@/lib/recebimento-avulso';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** A gaveta "Nota avulsa" na sessão da aba (`intencao-pendente.ts`, EST-R1-87). */
const TIPO_DA_NOTA = 'nota-avulsa';
type Item ={ id: string; nome: string; nomeComercial?: string | null; unidadeMedida?: string; validadeObrigatoria?: boolean };
type Fornecedor = { id: string; nome: string };
type Linha = {
  itemId: string;
  qtdEsperada: string;
  qtdRecebida: string;
  custoUnitario: string;
  divergencia: string;
  validade: string;
  /** Só no produto de validade obrigatória (EST-R3-01): a data, "sem validade" ou "não sei". */
  escolhaValidade: 'data' | 'sem' | 'naoSei';
  obs: string;
};

const DIVERGENCIAS = [
  { value: 'ok', label: 'OK' },
  { value: 'parcial', label: 'Parcial / faltou' },
  { value: 'nao_veio', label: 'Não veio' },
  { value: 'danificado', label: 'Danificado' },
  { value: 'excedente', label: 'Excedente' },
  { value: 'validade_curta', label: 'Validade curta demais' },
  { value: 'item_trocado', label: 'Veio outro produto' },
];

function sugere(esp: string, rec: string) {
  const e = Number(esp || 0);
  const r = Number(rec || 0);
  if (e > 0 && r === 0) return 'nao_veio';
  if (e > 0 && r < e) return 'parcial';
  if (e > 0 && r > e) return 'excedente';
  return 'ok';
}

function linhaVazia(itens: Item[]): Linha {
  return {
    itemId: itens[0]?.id ?? '',
    qtdEsperada: '',
    qtdRecebida: '',
    custoUnitario: '',
    divergencia: 'ok',
    validade: '',
    escolhaValidade: 'data',
    obs: '',
  };
}

export function RecebimentoForm({
  fornecedores,
  itens,
  onCreated,
  onCancel,
}: {
  fornecedores: Fornecedor[];
  itens: Item[];
  onCreated: () => void;
  onCancel: () => void;
}) {
  const [fornecedorId, setFornecedorId] = useState('');
  // A data da nota (EST-R4-10): o campo mostra o dia DA LOJA que o servidor devolve (o fuso gravado dela; o `hojeNaLoja` do
  // navegador é só o de antes da resposta) e só vai ao servidor se a pessoa a ESCOLHEU — sem escolha, ele grava o dia da loja.
  // Antes era o dia de São Paulo, sempre mandado: às 23h30 de 31/12 em Manaus a nota entrava em 01/01.
  const [data, setData] = useState(() => hojeNaLoja());
  const dataEscolhida = useRef(false);
  useEffect(() => {
    api
      .get('/recebimentos/hoje')
      .then((r: unknown) => {
        const dia = diaDoServidor(r);
        if (dia && !dataEscolhida.current) setData(dia);
      })
      .catch(() => {});
  }, []);
  const [vencimento, setVencimento] = useState('');
  const [notaRef, setNotaRef] = useState('');
  const [notaFotoRef, setNotaFotoRef] = useState('');
  const [obs, setObs] = useState('');
  const [linhas, setLinhas] = useState<Linha[]>([linhaVazia(itens)]);
  const [erro, setErro] = useState('');
  const [saving, setSaving] = useState(false);
  const formId = useId();

  function setLinha(i: number, patch: Partial<Linha>) {
    setLinhas((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  }
  const obrigatoria = (itemId: string) => itens.find((it) => it.id === itemId)?.validadeObrigatoria === true;
  const unidadeDe = (itemId: string) => itens.find((it) => it.id === itemId)?.unidadeMedida || undefined;

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setErro('');
    const validas = linhas.filter((l) => l.itemId);
    if (validas.length === 0) return setErro('Adicione ao menos um item.');
    // Nada negativo (EST-R1-41): custo −R$ 30 deixava o custo médio negativo; R$ 0 vale (bonificação). O servidor confere de novo.
    const problema = problemaNosNumeros(validas);
    if (problema) return setErro(problema);
    const corpo = {
      fornecedorId: fornecedorId || undefined,
      data: dataParaEnviar(data, dataEscolhida.current),
      vencimento: vencimento || undefined,
      notaRef: notaRef || undefined,
      notaFotoRef: notaFotoRef || undefined,
      obs: obs || undefined,
      itens: validas.map((l) => ({
        itemId: l.itemId,
        qtdEsperada: l.qtdEsperada ? Number(l.qtdEsperada) : 0,
        qtdRecebida: l.qtdRecebida ? Number(l.qtdRecebida) : 0,
        custoUnitario: l.custoUnitario ? Number(l.custoUnitario) : undefined,
        divergencia: l.divergencia,
        ...validadeDaLinha(l, obrigatoria(l.itemId)),
        obs: l.obs || undefined,
        // A unidade que a gaveta mostrou (EST-R1-72): trocada no cadastro depois de abrir, o servidor recusa (409) em vez de
        // guardar "2" digitado em kg num produto que já está em grama.
        unidade: unidadeDe(l.itemId),
      })),
    };
    // A INTENÇÃO desta nota (EST-R1-87, auditoria do Estoque, rodada 1 de 06/12/2026; V149): a resposta se perdia depois de salvar,
    // a pessoa salvava o mesmo formulário de novo e nasciam dois rascunhos (a nota 909, 80 g a R$ 0,02/g, duas vezes). Agora o
    // reenvio leva a MESMA chave e o servidor devolve a nota já criada (outro conteúdo = 409 com o gravado); a chave sobrevive ao
    // recarregar (`intencao-pendente.ts`) e só a resposta (ou a recusa) a libera. Abrir "Nota avulsa" de novo depois da resposta é
    // outra nota, de propósito.
    const armazem = sessaoDoNavegador();
    const chave = chaveDaIntencao(armazem, TIPO_DA_NOTA, donoDaIntencao(getColaboradorDaSessao(), getUnidadeAtual()), corpo, uuid, {
      qualquerConteudo: true,
    }); // ANTES do envio
    setSaving(true);
    try {
      await api.criarRecebimento({ chave, ...corpo });
      liberarIntencao(armazem, TIPO_DA_NOTA, chave);
      onCreated();
    } catch (err) {
      if (respostaDecidiu(err)) liberarIntencao(armazem, TIPO_DA_NOTA, chave); // recusado (4xx): a próxima é outra intenção
      setErro(err instanceof Error ? err.message : 'Erro ao salvar');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Gaveta
      larga
      titulo="Novo recebimento"
      aoFechar={onCancel}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} disabled={saving}>
            {saving ? 'Salvando…' : 'Salvar recebimento (rascunho)'}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={salvar} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="fr">Fornecedor</Label>
            <Select
              id="fr"
              value={fornecedorId}
              onChange={(e) => setFornecedorId(e.target.value)}
            >
              <option value="">— sem fornecedor —</option>
              {fornecedores.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.nome}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="dt">Data</Label>
            <Input
              id="dt"
              type="date"
              value={data}
              onChange={(e) => {
                dataEscolhida.current = true;
                setData(e.target.value);
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="venc">Vencimento (conta a pagar)</Label>
            <Input
              id="venc"
              type="date"
              value={vencimento}
              onChange={(e) => setVencimento(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="nr">Nº / identificação da nota</Label>
            <Input
              id="nr"
              value={notaRef}
              onChange={(e) => setNotaRef(e.target.value)}
              placeholder="Opcional"
            />
          </div>
          <div className="space-y-1.5" role="group" aria-labelledby="recebimento-foto-rotulo">
            <Label id="recebimento-foto-rotulo">Foto da nota</Label>
            <ImageUpload value={notaFotoRef} onChange={setNotaFotoRef} />
          </div>
        </div>

        <div className="space-y-3" role="group" aria-labelledby="recebimento-itens-rotulo">
          <div className="flex items-center justify-between">
            <Label id="recebimento-itens-rotulo">Conferência de itens</Label>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setLinhas((ls) => [...ls, linhaVazia(itens)])}
            >
              <Plus className="h-4 w-4" /> Item
            </Button>
          </div>

          {itens.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Cadastre itens de estoque primeiro (seção Estoque abaixo).
            </p>
          )}

          {linhas.map((l, i) => (
            <div
              key={i}
              className="space-y-2 rounded-lg border border-border p-3"
            >
              <div className="flex items-center gap-2">
                <Select
                  aria-label={`Item ${i + 1} da nota`}
                  value={l.itemId}
                  onChange={(e) => setLinha(i, { itemId: e.target.value })}
                >
                  {itens.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.nome}
                      {/* O nome que vem na nota (mig 311), quando o cadastro tem. */}
                      {nomeDeApoio(it) ? ` — na compra: ${nomeDeCompra(it)}` : ''}
                      {it.unidadeMedida ? ` (${it.unidadeMedida})` : ''}
                    </option>
                  ))}
                </Select>
                {linhas.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Remover item"
                    onClick={() =>
                      setLinhas((ls) => ls.filter((_, idx) => idx !== i))
                    }
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="space-y-1">
                  {/* um conjunto de campos por item da nota: o id leva a posição do item */}
                  <Label htmlFor={`recebimento-${i}-esperado`} className="text-xs">Esperado</Label>
                  <Input
                    id={`recebimento-${i}-esperado`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="any"
                    value={l.qtdEsperada}
                    onChange={(e) =>
                      setLinha(i, {
                        qtdEsperada: e.target.value,
                        divergencia: sugere(e.target.value, l.qtdRecebida),
                      })
                    }
                    placeholder="0"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`recebimento-${i}-recebido`} className="text-xs">Recebido</Label>
                  <Input
                    id={`recebimento-${i}-recebido`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="any"
                    value={l.qtdRecebida}
                    onChange={(e) =>
                      setLinha(i, {
                        qtdRecebida: e.target.value,
                        divergencia: sugere(l.qtdEsperada, e.target.value),
                      })
                    }
                    placeholder="0"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`recebimento-${i}-custo`} className="text-xs">Custo unit. (R$)</Label>
                  <Input
                    id={`recebimento-${i}-custo`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="any"
                    value={l.custoUnitario}
                    onChange={(e) =>
                      setLinha(i, { custoUnitario: e.target.value })
                    }
                    placeholder="0,00"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`recebimento-${i}-divergencia`} className="text-xs">Divergência</Label>
                  <Select
                    id={`recebimento-${i}-divergencia`}
                    value={l.divergencia}
                    onChange={(e) => setLinha(i, { divergencia: e.target.value })}
                  >
                    {DIVERGENCIAS.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`recebimento-${i}-validade`} className="text-xs">
                    Validade{obrigatoria(l.itemId) ? ' (obrigatória)' : ''}
                  </Label>
                  {/* Produto com "Validade obrigatória no recebimento" (EST-R3-01): a data, "sem validade" ou "não sei" — a
                      mesma regra do pedido de compra; o servidor confere. "Não sei" deixa a validade pendente no lote. */}
                  {obrigatoria(l.itemId) && (
                    <Select
                      aria-label={`Validade do item ${i + 1}: como informar`}
                      value={l.escolhaValidade}
                      onChange={(e) => setLinha(i, { escolhaValidade: e.target.value as Linha['escolhaValidade'], ...(e.target.value === 'data' ? {} : { validade: '' }) })}
                    >
                      <option value="data">Informar a data</option>
                      <option value="sem">Sem validade</option>
                      <option value="naoSei">Não sei (fica pendente)</option>
                    </Select>
                  )}
                  {(!obrigatoria(l.itemId) || l.escolhaValidade === 'data') && (
                    <Input
                      id={`recebimento-${i}-validade`}
                      type="date"
                      value={l.validade}
                      onChange={(e) => setLinha(i, { validade: e.target.value })}
                    />
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="ob">Observações</Label>
          <Input
            id="ob"
            value={obs}
            onChange={(e) => setObs(e.target.value)}
            placeholder="Opcional"
          />
        </div>

        {erro && (
          <p role="alert" className="text-sm text-destructive">
            {erro}
          </p>
        )}

        <p className="text-xs text-secondary-foreground">
          Salvar cria um rascunho. O estoque só é atualizado ao{' '}
          <strong>confirmar</strong> o recebimento na lista.
        </p>
      </form>
    </Gaveta>
  );
}
