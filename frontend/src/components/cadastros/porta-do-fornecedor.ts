'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiContas } from '@/lib/api-contas-a-pagar';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

// CADASTROS › FORNECEDORES TEM "COMO ELE RECEBE"? Quem diz é o SERVIDOR, uma vez ao abrir a parte de Fornecedores: com as contas
// conferidas ligadas e a pessoa sendo presidente ou gerente, sim. Desligadas, sem a rota (o servidor da loja) ou sem a permissão: o
// cadastro fica como sempre foi. Se a resposta não chega, o cadastro também continua, com o aviso e "Tentar de novo": quem protege o
// CNPJ, o telefone e o e-mail é o servidor, que recusa a troca sem o PIN.

export type PortaDoFornecedor = { tipo: 'lendo' } | { tipo: 'desligada' } | { tipo: 'erro'; msg: string } | { tipo: 'ligada' };

export function usePortaDoFornecedor(perguntar: boolean): { porta: PortaDoFornecedor; tentar: () => void } {
  const [porta, setPorta] = useState<PortaDoFornecedor>(perguntar && !NO_SERVIDOR_DA_LOJA ? { tipo: 'lendo' } : { tipo: 'desligada' });
  const ler = useRef(soAMaisNova()).current;
  const tentar = useCallback(() => {
    if (NO_SERVIDOR_DA_LOJA) return;
    setPorta({ tipo: 'lendo' });
    void ler(
      () => apiContas.pinDoFornecedor(),
      (r) => setPorta(typeof (r as { tipo?: unknown } | null)?.tipo === 'string' ? { tipo: 'ligada' } : { tipo: 'desligada' }),
      (e) => setPorta(e instanceof ApiError && [403, 404, 409].includes(e.status) ? { tipo: 'desligada' } : { tipo: 'erro', msg: handleApiError(e, 'O Regem não respondeu.') }),
    );
  }, [ler]);
  useEffect(() => {
    if (perguntar) tentar();
    return () => ler.invalidar();
  }, [perguntar, tentar, ler]);
  return { porta, tentar };
}
