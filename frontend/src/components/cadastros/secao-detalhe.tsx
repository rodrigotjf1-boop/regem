'use client';

import { useState } from 'react';
import { ArrowLeft, Pencil, Trash2, X } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { toast } from '@/lib/toast';
import { EntityForm, type FieldDef } from '@/components/cadastros/entity-form';
import { type Secao } from '@/components/cadastros/build-secoes';
import { useConfirmarMei } from '@/components/cadastros/confirmar-mei';
import { DadosPessoais, veDadosPessoais } from '@/components/cadastros/dados-pessoais';
import { ComoEleRecebe } from '@/components/cadastros/como-ele-recebe';
import { FornecedoresDasCompras, ID_DOS_FORNECEDORES } from '@/components/cadastros/fornecedores/fornecedores-das-compras';
import { usePortaDoFornecedor } from '@/components/cadastros/porta-do-fornecedor';
import { QuandoEntrega } from '@/components/cadastros/quando-entrega';
import { useComprasLigadas } from '@/components/compras/use-compras-ligadas';
import { useLeitura } from '@/components/relatorios/leitura';
import { Gaveta } from '@/components/ui/sobreposto';
import { getCategoria } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import { cnpjComMascara } from '@/lib/br';
import { camposForaDoFormulario, ondeMudam } from '@/lib/fornecedores-das-compras';
import { cn } from '@/lib/utils';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Converte o valor da linha no defaultValue (string) que o EntityForm espera.
function toDefault(field: FieldDef, row: any): string {
  if (field.fromRow) return field.fromRow(row);
  const val = row[field.name];
  if (Array.isArray(val)) return val.join(',');
  if (typeof val === 'boolean') return val ? '1' : '';
  if (val === null || val === undefined) return '';
  const s = String(val);
  if (field.type === 'time') return s.slice(0, 5);
  if (field.type === 'date') return s.slice(0, 10);
  // O CNPJ é guardado sem a pontuação (e o com letras, em maiúscula): na edição, volta com a máscara.
  if (field.type === 'cnpj') return cnpjComMascara(s);
  return s;
}


// Detalhe de uma seção: cadastro + lista dos itens já cadastrados (editar/excluir).
export function SecaoDetalhe({
  sec,
  ver,
  onBack,
  reload,
}: {
  sec: Secao;
  ver: number;
  onBack: () => void;
  reload: () => Promise<void>;
}) {
  const [editId, setEditId] = useState<string | null>(null);
  const [erro, setErro] = useState('');
  const [excluindo, setExcluindo] = useState<string | null>(null);
  // Colaboradores (mig 576): a pessoa recém-cadastrada — a parte "Dados pessoais" aparece logo depois de salvar a pessoa.
  const [recemCriado, setRecemCriado] = useState<{ id: string; nome?: string } | null>(null);
  // Colaboradores (mig 596): o empregado que passa a MEI pede a confirmação da loja; as outras recusas ficam no formulário.
  const { comConfirmacao, dialogo: dialogoDoMei } = useConfirmarMei();
  const { porta, tentar } = usePortaDoFornecedor(!!sec.comoRecebe);
  const comoRecebe = porta.tipo === 'ligada';
  const [recebendo, setRecebendo] = useState<{ id: string; nome: string } | null>(null);
  // "Quando entrega" (compras prontas, mig 623): os dias do fornecedor, só com a chave ligada e para quem a porta deixa mudar.
  const prontas = useComprasLigadas() && !!sec.comoRecebe;
  const quandoEntrega = prontas && getCategoria() !== 'supervisao';
  const [entregando, setEntregando] = useState<{ id: string; nome: string } | null>(null);
  const comBotoes = comoRecebe || quandoEntrega;
  // Com as compras ligadas (mig 635), a lista dos fornecedores traz quem atrasa, quem entrega errado e de quem falta a licença. Enquanto ela não
  // chega, se não chega e enquanto alguém edita na linha, a lista é a de sempre.
  const dasCompras = useLeitura(apiCompras.fornecedores, 'fornecedores', prontas, ver);
  const comAsCompras = !!dasCompras.dados && editId === null;
  const [naGaveta, setNaGaveta] = useState<string | null>(null);
  const doPin = { contas: comoRecebe, compras: prontas };
  const rows: any[] = sec.rows ?? [];
  const label = sec.rowLabel ?? ((r: any) => r.nome ?? r.id);
  const podeEditar = !!sec.update;
  const podeExcluir = !!sec.remove;

  async function excluir(r: any) {
    if (!sec.remove) return;
    if (!confirm(`Excluir "${label(r)}"? Esta ação não pode ser desfeita.`)) {
      return;
    }
    setErro('');
    setExcluindo(r.id);
    try {
      await sec.remove(r.id);
      await reload();
      toast.success(`"${label(r)}" excluído.`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Erro ao excluir';
      setErro(msg);
      // Toast além do texto: o aviso fica acima da lista e passava despercebido
      // quando o formulário empurrava a mensagem para fora da tela.
      toast.error(msg);
    } finally {
      setExcluindo(null);
    }
  }

  function editFields(row: any): FieldDef[] {
    return sec.fields
      .filter((f) => !(sec.editHide ?? []).includes(f.name) && !camposForaDoFormulario(doPin).includes(f.name))
      .map((f) => ({ ...f, defaultValue: toDefault(f, row), ...(f.optionsFromRow ? { options: f.optionsFromRow(row) } : {}), ...(f.requiredFromRow ? { required: f.requiredFromRow(row) } : {}) }));
  }

  const edicao = (r: any, fechar: () => void) => (
    <>
      <EntityForm
        key={`edit-${r.id}-${ver}`}
        fields={editFields(r)}
        submitLabel="Salvar alterações"
        onSubmit={async (v) => {
          await comConfirmacao((confirma) => sec.update!(r.id, { ...v, ...confirma }));
          fechar();
          await reload();
          toast.success('Alterações salvas.');
        }}
      />
      {ondeMudam(doPin) && <p className="break-words text-xs text-muted-foreground">{ondeMudam(doPin)}</p>}
    </>
  );
  const editando = naGaveta === null ? undefined : rows.find((r) => r.id === naGaveta);

  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" /> Cadastros
      </button>

      <Card className="p-4">
        <h2 className="mb-3 font-display text-lg font-semibold">{sec.titulo}</h2>
        <EntityForm
          key={`${sec.key}-${ver}`}
          fields={sec.fields}
          submitLabel="Adicionar"
          onSubmit={async (v) => {
            const criado = await comConfirmacao((confirma) => sec.submit({ ...v, ...confirma }));
            await reload();
            toast.success('Cadastro salvo.');
            if (sec.dadosPessoais && criado?.id) setRecemCriado({ id: String(criado.id), nome: criado.nome ?? undefined });
          }}
        />
      </Card>

      {sec.dadosPessoais && recemCriado && veDadosPessoais() && (
        <Card className="space-y-2 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 break-words text-sm text-muted-foreground">Pessoa cadastrada. Agora, se quiser:</p>
            <Button variant="ghost" size="sm" onClick={() => setRecemCriado(null)}>
              <X className="h-4 w-4" /> Fechar
            </Button>
          </div>
          <DadosPessoais colaboradorId={recemCriado.id} nome={recemCriado.nome} />
        </Card>
      )}

      {erro && (
        <p role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      )}

      {porta.tipo === 'erro' && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          <span className="min-w-0 flex-1 basis-60 break-words">Não consegui ver como os fornecedores recebem. {porta.msg}</span>
          <Button type="button" variant="outline" size="sm" onClick={tentar}>
            Tentar de novo
          </Button>
        </div>
      )}

      {!dasCompras.dados && dasCompras.erro && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          <span className="min-w-0 flex-1 basis-60 break-words">Não consegui ler as entregas e as licenças dos fornecedores. {dasCompras.erro}</span>
          <Button type="button" variant="outline" size="sm" onClick={dasCompras.recarregar} disabled={dasCompras.carregando}>
            Tentar de novo
          </Button>
        </div>
      )}

      {rows.length > 0 && comAsCompras && dasCompras.dados && (
        <FornecedoresDasCompras leitura={dasCompras} lista={dasCompras.dados} cadastrados={rows} comoRecebe={comoRecebe} excluindo={excluindo}
          aoEditar={podeEditar ? setNaGaveta : undefined}
          aoExcluir={podeExcluir ? (id) => void excluir(rows.find((r) => r.id === id) ?? { id }) : undefined}
          aoMudarCadastro={() => void reload()} />
      )}
      {editando && (
        <Gaveta titulo={`Editar: ${label(editando)}`} aoFechar={() => setNaGaveta(null)} voltarPara={ID_DOS_FORNECEDORES}>
          <div className="space-y-3">{edicao(editando, () => setNaGaveta(null))}</div>
        </Gaveta>
      )}

      {rows.length > 0 && !comAsCompras && (
        <Card className="p-4">
          <p className="mb-3 text-sm font-medium text-muted-foreground">
            Cadastrados ({rows.length})
          </p>
          <ul className="space-y-2">
            {rows.map((r) => (
              <li
                key={r.id}
                className="rounded-lg border border-border p-2.5"
              >
                {editId === r.id && podeEditar ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium">Editando</span>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setEditId(null)}
                      >
                        <X className="h-4 w-4" /> Cancelar
                      </Button>
                    </div>
                    {edicao(r, () => setEditId(null))}
                    {/* Fora do formulário acima: botão e gravação próprios (só o presidente e o gerente veem). */}
                    {sec.dadosPessoais && <DadosPessoais colaboradorId={r.id} nome={r.nome} />}
                  </div>
                ) : (
                  <div className={cn('flex items-center justify-between gap-2', comBotoes && 'flex-wrap')}>
                    <span className={cn('min-w-0 text-sm', comBotoes ? 'flex-1 basis-40 break-words' : 'truncate')}>{label(r)}</span>
                    <div className={cn('flex items-center gap-1', quandoEntrega ? 'flex-wrap' : 'flex-none')}>
                      {quandoEntrega && (
                        <Button type="button" variant="outline" size="sm" aria-label={`Quando entrega: ${label(r)}`} onClick={() => setEntregando({ id: String(r.id), nome: label(r) })}>
                          Quando entrega
                        </Button>
                      )}
                      {comoRecebe && (
                        <Button type="button" variant="outline" size="sm" aria-label={`Como ele recebe: ${label(r)}`} onClick={() => setRecebendo({ id: String(r.id), nome: label(r) })}>
                          Como ele recebe
                        </Button>
                      )}
                      {podeEditar && (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Editar"
                          onClick={() => {
                            setErro('');
                            setEditId(r.id);
                            // A edição já tem a parte dos dados pessoais: a do recém-cadastrado sai (nunca duas da mesma pessoa).
                            setRecemCriado(null);
                          }}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                      )}
                      {podeExcluir && (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Excluir"
                          disabled={excluindo === r.id}
                          onClick={() => excluir(r)}
                        >
                          {excluindo === r.id ? (
                            <span className="text-xs">…</span>
                          ) : (
                            <Trash2 className="h-4 w-4" />
                          )}
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {dialogoDoMei}
      {entregando && <QuandoEntrega key={`entrega-${entregando.id}`} id={entregando.id} nome={entregando.nome} aoFechar={() => setEntregando(null)} />}
      {recebendo && <ComoEleRecebe key={`recebe-${recebendo.id}`} id={recebendo.id} nome={recebendo.nome} aoFechar={() => setRecebendo(null)} aoMudar={() => void reload()} />}
    </div>
  );
}
