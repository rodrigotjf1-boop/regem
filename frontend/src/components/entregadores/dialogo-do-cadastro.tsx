'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import { apiEntregadores, type EntregadorAberto, type MudancaDoCadastro, type Veiculo } from '@/lib/api-entregadores';
import { cnpjLimpo, cnpjValido, mascaraCnpj } from '@/lib/br';
import { toast } from '@/lib/toast';
import { VEICULOS } from './textos';
import { useAcao } from './use-acao';

// "EDITAR O CADASTRO" DO ENTREGADOR (protótipo, aba "Entregadores"): com que ele entrega, o valor por km do contrato à parte (do
// empregado) e o CNPJ (do MEI). Só o que mudou vai ao servidor; o que ficou como estava não é mandado (V16). O vínculo, a função
// e o nome continuam em Cadastros › Colaboradores.

const KM_MAXIMO = 10_000;

export function DialogoDoCadastro({ e, verFinanceiro, aoFechar, aoMudar }: { e: EntregadorAberto; verFinanceiro: boolean; aoFechar: () => void; aoMudar: () => void }) {
  const mei = e.vinculo === 'mei';
  const [veiculo, setVeiculo] = useState<Veiculo | ''>(e.veiculoInformado ? e.veiculo : '');
  const kmAntes = e.kmCentavos != null ? (e.kmCentavos / 100).toFixed(2) : '';
  const [km, setKm] = useState(kmAntes);
  const [cnpj, setCnpj] = useState('');
  const { ocupado, erro, setErro, fazer } = useAcao<'salvar'>();
  const deMoto = (veiculo || 'moto') === 'moto';

  const salvar = (ev: React.FormEvent) => {
    ev.preventDefault();
    const mudou: MudancaDoCadastro = {};
    if (veiculo && (!e.veiculoInformado || veiculo !== e.veiculo)) mudou.veiculo = veiculo;
    if (!mei && verFinanceiro && deMoto && km !== kmAntes) {
      const centavos = km ? Math.round(Number(km) * 100) : null;
      if (centavos !== null && (centavos < 1 || centavos > KM_MAXIMO)) {
        setErro('O valor por km vai de R$ 0,01 a R$ 100,00.');
        return;
      }
      mudou.kmCentavos = centavos;
    }
    if (mei && cnpj.trim()) {
      if (!cnpjValido(cnpj)) {
        setErro('Confira o CNPJ: ele não fecha.');
        return;
      }
      mudou.cnpj = cnpjLimpo(cnpj);
    }
    if (!Object.keys(mudou).length) {
      aoFechar();
      return;
    }
    void fazer(
      'salvar',
      async () => {
        await apiEntregadores.salvarCadastro(e.colaboradorId, mudou);
        toast.success('Cadastro salvo.');
        aoMudar();
      },
      'Não deu para salvar o cadastro. Tente de novo.',
    );
  };

  return (
    <Dialogo
      titulo={`Cadastro de ${e.nome}`}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={!!ocupado} onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="submit" form="cadastro-do-entregador" disabled={!!ocupado}>
            {ocupado ? 'Salvando…' : 'Salvar'}
          </Button>
        </>
      }
    >
      <form id="cadastro-do-entregador" onSubmit={salvar} className="space-y-3 text-sm">
        <div className="space-y-1">
          <Label htmlFor="cadastro-veiculo">Entrega de</Label>
          <Select
            id="cadastro-veiculo"
            value={veiculo}
            disabled={!!ocupado}
            onChange={(ev) => {
              setVeiculo(ev.target.value as Veiculo);
              setErro('');
            }}
            data-foco-inicial
          >
            {!e.veiculoInformado && <option value="">Não informado (vale moto)</option>}
            {VEICULOS.map((v) => (
              <option key={v.v} value={v.v}>
                {v.rotulo}
              </option>
            ))}
          </Select>
          <p className={`m-0 break-words text-xs ${texto2}`}>
            {mei
              ? 'A pasta do motofrete é só de quem entrega de moto.'
              : 'A periculosidade de 30% e a pasta do motofrete são só de quem entrega de moto. Vale para os turnos convocados daqui em diante.'}
          </p>
        </div>
        {!mei && deMoto && verFinanceiro && (
          <div className="space-y-1">
            <Label htmlFor="cadastro-km">Ressarcimento da moto, por km</Label>
            <InputMoeda
              id="cadastro-km"
              value={km}
              disabled={!!ocupado}
              onChange={(v) => {
                setKm(v);
                setErro('');
              }}
              className="max-w-xs"
            />
            <p className={`m-0 break-words text-xs ${texto2}`}>O valor do contrato à parte. Vale para as saídas medidas daqui em diante.</p>
          </div>
        )}
        {!mei && deMoto && !verFinanceiro && (
          <p className={`m-0 break-words text-xs ${texto2}`}>O valor por km só aparece para quem tem a permissão &quot;Ver valores em R$&quot;.</p>
        )}
        {mei && (
          <div className="space-y-1">
            <Label htmlFor="cadastro-cnpj">CNPJ do MEI</Label>
            <Input
              id="cadastro-cnpj"
              value={cnpj}
              autoComplete="off"
              disabled={!!ocupado}
              placeholder={e.cnpjMascarado ?? undefined}
              onChange={(ev) => {
                setCnpj(mascaraCnpj(ev.target.value));
                setErro('');
              }}
              className="max-w-xs"
            />
            <p className={`m-0 break-words text-xs ${texto2}`}>
              {e.cnpjMascarado ? 'Em branco, fica o que está no cadastro.' : 'É com ele que o Regem confere de quem é a NFS-e.'}
            </p>
          </div>
        )}
        <p className={`m-0 break-words text-xs ${texto2}`}>O nome, a função e o vínculo ficam em Cadastros › Colaboradores.</p>
        {erro && (
          <p className="m-0 break-words font-semibold text-destructive" role="alert">
            {erro}
          </p>
        )}
      </form>
    </Dialogo>
  );
}
