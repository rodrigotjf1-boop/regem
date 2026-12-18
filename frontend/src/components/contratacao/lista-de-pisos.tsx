'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Select } from '@/components/ui/select';
import { Selo, texto2 } from '@/components/ui/lista';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { getCategoria } from '@/lib/api';
import { apiContratacao, dataCurta, reais, type PisoDaFuncao } from '@/lib/api-contratacao';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';

// O PISO DA FUNÇÃO em Pessoas › Contratação › Ajustes (frente 1 da contratação, mig 581): o menor salário do mês que a
// convenção ou o acordo coletivo garante a cada função. A gaveta "Abrir vaga CLT" confere o salário contra o maior piso
// que já vale para a função (o da loja ou o da empresa toda) e não publica abaixo dele.

type Estado =
  | { tipo: 'carregando' }
  | { tipo: 'erro'; motivo: string }
  | { tipo: 'pronto'; pisos: PisoDaFuncao[]; funcoes: { id: string; nome: string }[]; presidente: boolean };

const ID = 'piso';

export function ListaDePisos() {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [criando, setCriando] = useState(false);
  const [excluindo, setExcluindo] = useState<PisoDaFuncao | null>(null);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    ler(
      () => apiContratacao.pisos(),
      (d) => setEstado({ tipo: 'pronto', pisos: d.pisos ?? [], funcoes: d.funcoes ?? [], presidente: getCategoria() === 'presidente' }),
      (e) => setEstado({ tipo: 'erro', motivo: e instanceof Error ? e.message : '' }),
    );
  }, [ler]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  if (estado.tipo === 'carregando') return <p className={`text-sm ${texto2}`} role="status">Lendo os pisos…</p>;
  if (estado.tipo === 'erro') {
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
        <span className="min-w-0 flex-1 basis-56">Não deu para ler os pisos agora. Nada se perdeu.</span>
        <Button type="button" variant="outline" size="sm" onClick={carregar}>
          Tentar de novo
        </Button>
      </div>
    );
  }

  const { pisos, funcoes, presidente } = estado;
  return (
    <div className="space-y-3">
      {pisos.length === 0 ? (
        <p className={`text-sm ${texto2}`}>
          Nenhum piso cadastrado. Sem ele, a vaga CLT confere o salário contra o salário mínimo e avisa que falta o piso da função.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {pisos.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 text-sm">
              <div className="min-w-0 flex-1 basis-56 space-y-0.5">
                <p className="break-words font-semibold">
                  {p.funcaoNome} · <span className="font-mono">{reais(p.valorMes)}</span> por mês
                </p>
                <p className={`break-words text-xs ${texto2}`}>
                  {p.unidadeId ? (p.loja ?? 'Esta loja') : 'Empresa toda'}
                  {p.fonte ? ` · ${p.fonte}` : ''}
                  {p.criadoPorNome ? ` · cadastrado por ${p.criadoPorNome}` : ''}
                </p>
              </div>
              <Selo tom={p.vigente ? 'ok' : 'info'}>{p.vigente ? `Vale desde ${dataCurta(p.vigenciaInicio)}` : `Vale a partir de ${dataCurta(p.vigenciaInicio)}`}</Selo>
              {(p.unidadeId || presidente) && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setExcluindo(p)} aria-label={`Excluir o piso de ${p.funcaoNome}`}>
                  Excluir
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Button type="button" variant="outline" size="sm" onClick={() => setCriando(true)}>
        ＋ Novo piso
      </Button>

      {criando && (
        <GavetaNovoPiso
          funcoes={funcoes}
          aoFechar={() => setCriando(false)}
          aoSalvar={() => {
            setCriando(false);
            carregar();
          }}
        />
      )}
      {excluindo && (
        <DialogoExcluirPiso
          piso={excluindo}
          aoFechar={() => setExcluindo(null)}
          aoExcluir={() => {
            setExcluindo(null);
            carregar();
          }}
        />
      )}
    </div>
  );
}

function GavetaNovoPiso({ funcoes, aoFechar, aoSalvar }: { funcoes: { id: string; nome: string }[]; aoFechar: () => void; aoSalvar: () => void }) {
  const [funcaoId, setFuncaoId] = useState('');
  const [valor, setValor] = useState('');
  const [inicio, setInicio] = useState('');
  const [fonte, setFonte] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  const falta = !funcaoId ? 'Escolha a função.' : !valor || Number(valor) <= 0 ? 'Informe o piso do mês.' : !inicio ? 'Escolha a data em que o piso passa a valer.' : '';

  const salvar = async () => {
    if (falta || salvando) return;
    setSalvando(true);
    setErro('');
    try {
      const r = await apiContratacao.criarPiso({ funcaoId, valorMes: valor, vigenciaInicio: inicio, fonte: fonte.trim() || null });
      toast.success(r.repetido ? 'Esse piso já estava cadastrado.' : 'Piso salvo. A próxima vaga CLT desta função já confere por ele.');
      aoSalvar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não deu para salvar o piso agora. Tente de novo.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Gaveta
      titulo="Novo piso da função"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="button" onClick={salvar} disabled={!!falta || salvando}>
            {salvando ? 'Salvando…' : 'Salvar piso'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className={`text-sm ${texto2}`}>O piso vem da convenção ou do acordo coletivo da loja. Ele vale para esta loja, a partir da data escolhida.</p>
        <div className="space-y-1.5">
          <label htmlFor={`${ID}-funcao`} className="text-sm font-semibold">
            Função
          </label>
          <Select id={`${ID}-funcao`} value={funcaoId} onChange={(e) => setFuncaoId(e.target.value)}>
            <option value="">{funcoes.length ? 'Escolha a função' : 'Nenhuma função cadastrada'}</option>
            {funcoes.map((f) => (
              <option key={f.id} value={f.id}>
                {f.nome}
              </option>
            ))}
          </Select>
          <p className={`text-xs ${texto2}`}>
            Falta a função?{' '}
            <Link href="/cadastros" className="font-semibold text-primary underline-offset-2 hover:underline">
              ＋ cadastrar nova em Cadastros
            </Link>
          </p>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor={`${ID}-valor`} className="text-sm font-semibold">
              Piso do mês, em R$
            </label>
            <InputMoeda id={`${ID}-valor`} value={valor} onChange={setValor} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor={`${ID}-inicio`} className="text-sm font-semibold">
              Vale a partir de
            </label>
            <Input id={`${ID}-inicio`} type="date" value={inicio} onChange={(e) => setInicio(e.target.value)} />
          </div>
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${ID}-fonte`} className="text-sm font-semibold">
            De onde vem (opcional)
          </label>
          <Input id={`${ID}-fonte`} value={fonte} maxLength={120} placeholder="Ex.: convenção 2026/2027, cláusula 3ª" onChange={(e) => setFonte(e.target.value)} />
        </div>
        {(erro || falta) && (
          <p className={erro ? 'text-sm font-semibold text-destructive' : `text-sm ${texto2}`} role={erro ? 'alert' : 'status'}>
            {erro || falta}
          </p>
        )}
      </div>
    </Gaveta>
  );
}

function DialogoExcluirPiso({ piso, aoFechar, aoExcluir }: { piso: PisoDaFuncao; aoFechar: () => void; aoExcluir: () => void }) {
  const [excluindo, setExcluindo] = useState(false);
  const excluir = async () => {
    setExcluindo(true);
    try {
      await apiContratacao.excluirPiso(piso.id);
      toast.success('Piso excluído.');
      aoExcluir();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não deu para excluir o piso agora. Tente de novo.');
      setExcluindo(false);
    }
  };
  return (
    <Dialogo
      alerta
      titulo="Excluir o piso?"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" data-foco-inicial onClick={aoFechar}>
            Manter o piso
          </Button>
          <Button type="button" variant="destructive" onClick={excluir} disabled={excluindo}>
            {excluindo ? 'Excluindo…' : 'Excluir o piso'}
          </Button>
        </>
      }
    >
      <p className="text-sm">
        O piso de <b>{piso.funcaoNome}</b>, {reais(piso.valorMes)} por mês desde {dataCurta(piso.vigenciaInicio)}, sai da conferência das próximas vagas CLT.
        A vaga já publicada não muda.
      </p>
    </Dialogo>
  );
}
