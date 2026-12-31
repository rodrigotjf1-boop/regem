'use client';

import { useId, useState } from 'react';
import { BOTAO_DO_PE, Par, Pares } from '@/components/financeiro/contas/pecas';
import { CampoDaFoto, DialogoDaFoto, useFoto } from '@/components/manutencao/pecas';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { CorpoDaGaveta, Dica, useGaveta } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Selo } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { api, ApiError, handleApiError } from '@/lib/api';
import { apiSalao } from '@/lib/api-regras-do-salao';
import type { CertificadoLido } from '@/lib/curso-e-recados';
import { diaInteiro, DO_CURSO, type PessoaDoSalao } from '@/lib/regras-do-salao';
import { toast } from '@/lib/toast';
import { mudouNoMeio } from './pecas';

// O CURSO DE UMA PESSOA (a ajuda à mulher em risco): o dia que está no certificado, até quando vale, a foto dele e quem anotou. A foto só propõe
// o dia: quem confere e guarda é a pessoa. O curso de boas práticas da cozinha e os treinos de máquina são outros.

/** O que a foto trouxe. Sem `ref`, ela não é o certificado deste curso, e não fica guardada. */
interface FotoDoCertificado {
  ref: string | null;
  dia: string | null;
  aviso: string;
}
/** Quem lê a foto está fora do ar ou desligado: a foto vale do mesmo jeito, e a pessoa escreve o dia. */
const SEM_LEITURA: CertificadoLido = { especie: 'nao_li', aviso: 'A foto chegou. Escreva o dia que está nela.' };
async function mandarACertificado(lojaId: string, arquivo: File): Promise<FotoDoCertificado> {
  const lido = await apiSalao.lerCertificado(lojaId, arquivo).catch((e: unknown) => {
    // Sem conexão, ou a foto recusada, ela também não sobe: a pessoa vê o motivo.
    if (!(e instanceof ApiError) || e.status === 0 || e.code === 'ARQUIVO_INVALIDO') throw e;
    return SEM_LEITURA;
  });
  if (lido.especie !== 'certificado' && lido.especie !== 'nao_li') return { ref: null, dia: null, aviso: lido.aviso };
  const guardada = (await api.upload(arquivo)) as { url: string };
  return { ref: guardada.url, dia: lido.especie === 'certificado' ? lido.dia : null, aviso: lido.aviso };
}

export function CursoDaPessoa({
  pessoa,
  lojaId,
  hoje,
  titulo = 'O curso',
  voltarPara,
  aoFechar,
  aoMudar,
}: {
  pessoa: { id: string; nome: string };
  lojaId: string;
  hoje: string;
  titulo?: string;
  voltarPara: string;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const campo = useId();
  const envio = useEnvio();
  const { estado, g, carregar, trocar } = useGaveta(() => apiSalao.pessoa(pessoa.id, lojaId), 'Não consegui abrir o curso agora.');
  const [dia, setDia] = useState('');
  const [fotoRef, setFotoRef] = useState('');
  const [avisoDaFoto, setAvisoDaFoto] = useState('');
  const [vendo, setVendo] = useState(false);
  const f = useFoto<FotoDoCertificado>({
    mandar: (arquivo) => mandarACertificado(lojaId, arquivo),
    aoChegar: (r) => {
      setAvisoDaFoto(r.aviso);
      if (!r.ref) return f.tirar();
      setFotoRef(r.ref);
      if (r.dia) setDia((d) => d || r.dia!);
    },
    semFoto: 'Escreva o dia que está no certificado.',
  });
  const semAFoto = () => {
    setFotoRef('');
    setAvisoDaFoto('');
  };
  // A foto pode chegar depois: com o curso já anotado, ela entra no mesmo dia.
  const vale = dia || (fotoRef && g?.curso?.dia) || '';
  const pronto = !!g?.podeGravar && !f.foto?.indo && !!vale && vale <= hoje && (vale !== g.curso?.dia || !!fotoRef);
  const mudou = (e: Parameters<typeof mudouNoMeio>[0]) => mudouNoMeio(e, { reler: aoMudar, aoFechar });
  const gravou = (frase: string) => (p: PessoaDoSalao) => {
    toast.success(frase);
    setDia('');
    semAFoto();
    f.tirar();
    trocar(p);
    aoMudar();
  };
  const anotar = () => {
    if (!pronto) return;
    const corpo = { lojaId, dia: vale, ...(fotoRef ? { fotoRef } : {}) };
    void envio.mandar(corpo, (id) => apiSalao.anotarCurso(pessoa.id, { ...corpo, id }), gravou('Curso anotado.'), mudou);
  };
  const desfazer = (curso: string) => void envio.mandar({ desfazer: curso }, () => apiSalao.desfazerCurso(curso, { lojaId }), gravou('Desfeito.'), mudou);

  return (
    <>
      <Dialogo
        titulo={titulo}
        aoFechar={aoFechar}
        voltarPara={voltarPara}
        fecharNoFundo={false}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {g?.podeGravar && (
              <Button type="button" className={BOTAO_DO_PE} disabled={!pronto || envio.enviando} onClick={anotar}>
                {envio.enviando ? 'Um instante…' : 'Guardar'}
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-4 text-sm" data-curso-da-pessoa>
          <p className="break-words font-semibold">{pessoa.nome}</p>
          <CorpoDaGaveta estado={estado} lendo="Abrindo o curso" tentar={carregar}>
            {(p) => (
              <>
                <Selo tom={DO_CURSO[p.situacao].tom}>{DO_CURSO[p.situacao].rotulo}</Selo>
                {p.curso && (
                  <>
                    <Pares>
                      <Par rotulo="Curso">Ajuda à mulher em risco</Par>
                      <Par rotulo="Fez em">{diaInteiro(p.curso.dia)}</Par>
                      <Par rotulo="Vale até">{diaInteiro(p.curso.vence)}</Par>
                      <Par rotulo="Certificado">{p.curso.foto ? 'Com a foto guardada' : 'Sem a foto'}</Par>
                      {p.curso.porNome && <Par rotulo="Quem anotou">{p.curso.porNome}</Par>}
                    </Pares>
                    <div className="flex flex-wrap gap-2">
                      {p.curso.foto && (
                        <Button type="button" size="sm" variant="outline" onClick={() => setVendo(true)}>
                          Ver a foto
                        </Button>
                      )}
                      {p.podeGravar && (
                        <Button type="button" size="sm" variant="outline" className="h-auto min-h-10 whitespace-normal" disabled={envio.enviando} onClick={() => desfazer(p.curso!.id)}>
                          Desfazer esta anotação
                        </Button>
                      )}
                    </div>
                  </>
                )}
                {p.podeGravar && (
                  <>
                    <CampoDaFoto
                      f={f}
                      rotulo="Fotografar o certificado"
                      indo="Lendo o certificado…"
                      dito={avisoDaFoto}
                      dica="A foto propõe o dia, e você confere. Exame, atestado e laudo não entram aqui."
                      aoTirar={semAFoto}
                    />
                    {!f.foto && avisoDaFoto && (
                      <p role="alert" className="break-words rounded-md bg-warn/15 px-3 py-2 font-semibold">
                        {avisoDaFoto}
                      </p>
                    )}
                    <div className="space-y-1">
                      <Label htmlFor={`${campo}-dia`}>O dia que está no certificado</Label>
                      <Input id={`${campo}-dia`} type="date" max={hoje} value={dia} onChange={(e) => setDia(e.target.value)} className="min-w-0 max-w-56" />
                    </div>
                  </>
                )}
                <Dica>É o curso de ajuda à mulher em risco, e vale por um ano. O de boas práticas da cozinha é outro, e a aula de 2 minutos não conta como curso.</Dica>
              </>
            )}
          </CorpoDaGaveta>
          {envio.erro && (
            <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
              {envio.erro}
            </p>
          )}
        </div>
      </Dialogo>
      {vendo && g?.curso?.foto && <DialogoDaFoto titulo={`O certificado de ${pessoa.nome}`} endereco={g.curso.foto} aoFechar={() => setVendo(false)} />}
    </>
  );
}
