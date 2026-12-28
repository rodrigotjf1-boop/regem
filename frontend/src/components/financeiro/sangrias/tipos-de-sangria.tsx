'use client';

import { useState } from 'react';
import { Pencil, Power, RotateCcw } from 'lucide-react';
import { api, handleApiError } from '@/lib/api';
import { sangriasEm, type ListaDeTipos, type TipoDeSangria } from '@/lib/sangrias';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ListaDados, NomeComApoio, Selo, Situacoes, texto2, TituloLista, Vazio, type Situacao } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { TipoEmGaveta } from './tipo-em-gaveta';

const ID_TITULO = 'tipos-sangria-titulo';
const SITUACOES: Situacao<TipoDeSangria>[] = [{ rotulo: 'Fora de uso', filtro: (t) => !t.ativo }];

/** A lista da empresa (protótipo, aba "Tipos"): o que o caixa mostra em "Para quê?". Parar de usar não apaga: o histórico fica. */
export function TiposDeSangria({ lista, erro, aoTrocar, aoTentar }: {
  /** Nulo = ainda não foi lida. */
  lista: ListaDeTipos | null;
  erro: string;
  /** Cada gravação devolve a lista inteira de volta. */
  aoTrocar: (l: ListaDeTipos) => void;
  aoTentar: () => void;
}) {
  const [situacao, setSituacao] = useState(-1);
  const [editando, setEditando] = useState<TipoDeSangria | 'novo' | null>(null);
  const [ocupado, setOcupado] = useState('');

  async function fazer(quem: string, chamada: () => Promise<ListaDeTipos>, feito: string) {
    if (ocupado) return;
    setOcupado(quem);
    try {
      aoTrocar(await chamada());
      toast.success(feito);
    } catch (e) {
      toast.error(handleApiError(e, 'Não deu para guardar agora. Tente de novo.'));
      aoTentar(); // outra tela pode ter mudado a lista
    } finally {
      setOcupado('');
    }
  }

  const tipos = lista?.tipos ?? [];
  const emUso = tipos.filter((t) => t.ativo);
  const foraDeUso = tipos.length - emUso.length;
  const visiveis = situacao < 0 ? emUso : tipos.filter(SITUACOES[situacao].filtro);

  return (
    <section className="space-y-3" aria-labelledby={ID_TITULO}>
      <TituloLista id={ID_TITULO} titulo="Tipos de sangria" total={emUso.length} mostrando={emUso.length} um="tipo em uso" varios="tipos em uso" semLeitura={!lista}>
        {tipos.length > 0 && <Button type="button" onClick={() => setEditando('novo')}>＋ Novo tipo</Button>}
      </TituloLista>
      <p className={`text-sm ${texto2}`}>Quem faz a sangria escolhe um destes no caixa. A lista vale para todas as lojas da empresa.</p>
      {erro && (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-l-4 border-l-destructive p-4 text-sm">
          <p role="alert" className="min-w-0 flex-1 basis-60">
            <b>Não deu para ler os tipos agora.</b> {lista ? 'Aparecem os da última leitura.' : erro}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={aoTentar}>Tentar de novo</Button>
        </Card>
      )}
      {!lista ? (
        !erro && <SkeletonList rows={4} />
      ) : tipos.length === 0 ? (
        <Vazio>
          <div className="space-y-3">
            <p className="font-semibold text-foreground">Nenhum tipo cadastrado</p>
            <p>Enquanto não houver tipo, a sangria continua com o motivo escrito à mão.</p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button type="button" disabled={!!ocupado} onClick={() => void fazer('sugeridos', api.comecarTiposDeSangria, 'Tipos criados. Já valem no caixa.')}>
                {ocupado === 'sugeridos' ? 'Criando…' : `Começar com os ${lista.sugeridos} sugeridos`}
              </Button>
              <Button type="button" variant="outline" disabled={!!ocupado} onClick={() => setEditando('novo')}>Criar o primeiro</Button>
            </div>
          </div>
        </Vazio>
      ) : (
        <>
          {foraDeUso > 0 && <Situacoes base={tipos} opcoes={SITUACOES} valor={situacao} aoMudar={setSituacao} todas={{ rotulo: 'Em uso', filtro: (t) => t.ativo }} />}
          {visiveis.length === 0 ? (
            <Vazio>{situacao < 0 ? 'Nenhum tipo em uso. No caixa, a sangria volta a pedir só o motivo.' : 'Nenhum tipo fora de uso.'}</Vazio>
          ) : (
            <ListaDados
              legenda="Tipos de sangria"
              linhas={visiveis}
              chave={(t) => t.id}
              nome={(t) => t.nome}
              colunas={[
                { titulo: 'Tipo', celula: (t) => <NomeComApoio nome={t.nome} apoio={t.usos ? sangriasEm(t.usos) : 'nenhuma sangria ainda'}>{!t.ativo && <Selo>fora de uso</Selo>}</NomeComApoio> },
                { titulo: 'Conta como', celula: (t) => (t.contaComoGasto ? `Gasto: ${t.grupo}` : 'Não é gasto') },
                { titulo: 'Texto', celula: (t) => (t.pedeDescricao ? 'Pede o texto' : 'Opcional') },
              ]}
              acoes={(t) => [
                { rotulo: 'Editar', icone: Pencil, aoClicar: setEditando },
                t.ativo
                  ? { rotulo: 'Parar de usar', icone: Power, ocupada: () => !!ocupado, aoClicar: () => void fazer(t.id, () => api.mudarTipoDeSangria(t.id, { ativo: false, versao: t.versao }), `"${t.nome}" saiu do caixa. As sangrias já feitas continuam com ele.`) }
                  : { rotulo: 'Voltar a usar', icone: RotateCcw, ocupada: () => !!ocupado, aoClicar: () => void fazer(t.id, () => api.mudarTipoDeSangria(t.id, { ativo: true, versao: t.versao }), `"${t.nome}" voltou para o caixa.`) },
              ]}
            />
          )}
        </>
      )}
      {editando && lista && (
        <TipoEmGaveta
          tipo={editando === 'novo' ? null : editando}
          grupos={lista.grupos}
          voltarPara={ID_TITULO}
          aoFechar={() => setEditando(null)}
          aoSalvar={(l) => {
            aoTrocar(l);
            setEditando(null);
          }}
          aoMudarNoMeio={aoTentar}
        />
      )}
    </section>
  );
}
