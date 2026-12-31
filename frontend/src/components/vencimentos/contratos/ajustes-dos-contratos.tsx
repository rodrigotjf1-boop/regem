'use client';

import { useEffect, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { apiContratos } from '@/lib/api-contratos-da-loja';
import { ajustesNaTela, corpoDosAjustes, PRIMEIROS_AVISOS, type AjustesDosContratos as OsAjustes } from '@/lib/contratos-da-loja';
import { toast } from '@/lib/toast';
import { Parte } from '@/components/relatorios/bloco';
import { useLeitura } from '@/components/relatorios/leitura';
import { Ajustes, alterados, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { fixo, VistaDosAjustes } from '../vista-dos-ajustes';

// OS AJUSTES DOS CONTRATOS (protótipo `mockups/regem-caixa-e-contratos.html`, "Ajustes"), só do presidente. O que o Regem nunca faz aparece com o cadeado. Os avisos se ligam
// e desligam no Mister, junto dos outros.

const ID = 'contratos-ajustes';
const GRUPOS: GrupoDeAjustes[] = [
  {
    titulo: 'Os contratos',
    itens: [
      { id: 'primeiroAviso', rotulo: 'Primeiro aviso', ajuda: 'Do seguro e dos serviços. O do aluguel segue a lei: 18, 13 e 12 meses antes do fim.', tipo: 'selecao', opcoes: PRIMEIROS_AVISOS.map((n) => ({ v: String(n), rotulo: `${n} dias antes` })) },
      { id: 'conferirReajuste', rotulo: 'Conferir o reajuste do aluguel', ajuda: 'No mês do reajuste, peço para você comparar o boleto com o índice do contrato.', tipo: 'chave' },
      fixo('assinar', 'Assinar pela internet', 'Ainda não', 'Você assina com a outra parte e guarda o papel aqui.'),
      fixo('mandar', 'Mandar para fora', 'Com "enviar" e o número', 'Com documento junto, pede também o PIN.'),
      fixo('quemVe', 'Quem vê os valores', 'Só o presidente', 'O gerente vê a internet, os serviços e o que é emprestado da loja dele, sem o valor.'),
    ],
  },
];

export function AjustesDosContratos({ voltar, aoVoltar }: { voltar: string; aoVoltar: () => void }) {
  const leitura = useLeitura<OsAjustes>(() => apiContratos.ajustes(), 'ajustes-dos-contratos');
  const [gravados, setGravados] = useState<OsAjustes | null>(null);
  return (
    <VistaDosAjustes voltar={voltar} aoVoltar={aoVoltar}>
      {(aoMudarPendentes) => (
        <Parte leitura={leitura} oQue="os ajustes dos contratos">
          {(lidos) => <Formulario dados={gravados ?? lidos} aoGravar={setGravados} aoMudarPendentes={aoMudarPendentes} />}
        </Parte>
      )}
    </VistaDosAjustes>
  );
}

function Formulario({ dados, aoGravar, aoMudarPendentes }: { dados: OsAjustes; aoGravar: (d: OsAjustes) => void; aoMudarPendentes: (n: number) => void }) {
  const salvos: Valores = ajustesNaTela(dados);
  const [valores, setValores] = useState<Valores>(salvos);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const mudaram = alterados(GRUPOS, valores, salvos);
  const pendentes = mudaram.length;
  useEffect(() => aoMudarPendentes(pendentes), [pendentes, aoMudarPendentes]);

  const aoTitulo = () => document.getElementById(`${ID}-titulo`)?.focus();
  /** Outra pessoa salvou no meio: os de agora entram, e o que esta pessoa mexeu continua na tela para ela conferir e salvar de novo. */
  const relerOsDeAgora = async () => {
    const novos = await apiContratos.ajustes();
    aoGravar(novos);
    setValores((agora) => valoresDepoisDeSalvar(salvos, agora, ajustesNaTela(novos)));
  };
  const salvar = async () => {
    if (salvando || !pendentes) return;
    const enviados = valores;
    setSalvando(true);
    setErro('');
    try {
      const novos = await apiContratos.salvarAjustes(corpoDosAjustes(enviados, mudaram, dados.versao));
      aoGravar(novos);
      setValores((agora) => valoresDepoisDeSalvar(enviados, agora, ajustesNaTela(novos)));
      toast.success('Ajustes salvos.');
      setTimeout(aoTitulo, 0);
    } catch (e) {
      setErro(handleApiError(e, 'Não consegui salvar os ajustes agora. Tente de novo.'));
      if (e instanceof ApiError && e.code === 'AJUSTES_MUDARAM') await relerOsDeAgora().catch(() => undefined);
    } finally {
      setSalvando(false);
    }
  };
  return (
    <Ajustes
      id={ID}
      titulo="Ajustes dos contratos"
      grupos={GRUPOS}
      valores={valores}
      salvos={salvos}
      aoMudar={(chave, valor) => setValores((v) => ({ ...v, [chave]: valor }))}
      aoSalvar={() => void salvar()}
      aoDescartar={() => {
        setValores(salvos);
        setErro('');
        aoTitulo();
      }}
      salvando={salvando}
      erro={erro}
    />
  );
}
