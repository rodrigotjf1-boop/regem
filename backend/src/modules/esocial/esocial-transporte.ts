import { Injectable } from '@nestjs/common';
import { request } from 'node:https';
import { autoridadesSefaz } from '../fiscal/sefaz/icp-brasil';
import { cabecalhosSoap } from './esocial-soap';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O TRANSPORTE DO eSOCIAL: SOAP 1.1 por HTTPS com o e-CNPJ da DMS no aperto de mão (mTLS), TLS 1.2 (o MOD v1.16, item
// 7.1: "TLS 1.2 com autenticação mútua"), e o servidor CONFERIDO pela cadeia da ICP-Brasil (`autoridadesSefaz`: as raízes do
// Node + a AC Raiz v10 — a que a prova de 15/12/2026 usou; nunca `rejectUnauthorized: false`).
//
// O resultado nunca é exceção — quem chama decide pelo TIPO, e a diferença importa para não registrar duas vezes (V142):
//   • `resposta`     — o eSocial respondeu (qualquer HTTP); o corpo vai inteiro (até 2 MB);
//   • `nao_enviado`  — o pedido NÃO saiu inteiro (DNS, conexão recusada, TLS, certificado): nada chegou lá;
//   • `incerto`      — o pedido saiu inteiro e a resposta não veio (queda, prazo, 502/503/504 de um intermediário): pode ter
//                      chegado. Quem chama NUNCA reenvia sozinho; consulta.
// O prazo é TOTAL (V106): do DNS ao último byte.

export type ResultadoDoTransporte =
  | { tipo: 'resposta'; status: number; corpo: string }
  | { tipo: 'nao_enviado'; motivo: string }
  | { tipo: 'incerto'; motivo: string };

export interface PedidoAoEsocial {
  url: string;
  acao: string;
  envelope: string;
  chavePrivadaPem: string;
  certificadoPem: string;
  prazoTotalMs: number;
}

/** A porta para o eSocial — trocada nos testes por uma falsa (nenhuma chamada real sai de um teste). */
export abstract class TransporteDoEsocial {
  abstract enviar(p: PedidoAoEsocial): Promise<ResultadoDoTransporte>;
}

const LIMITE_DA_RESPOSTA = 2 * 1024 * 1024;

@Injectable()
export class TransporteHttpsDoEsocial extends TransporteDoEsocial {
  enviar(p: PedidoAoEsocial): Promise<ResultadoDoTransporte> {
    const corpo = Buffer.from(p.envelope, 'utf8');
    return new Promise((resolver) => {
      let terminou = false;
      let pedidoSaiu = false;
      const fim = (r: ResultadoDoTransporte) => {
        if (terminou) return;
        terminou = true;
        clearTimeout(prazo);
        resolver(r);
      };
      const req = request(
        p.url,
        {
          method: 'POST',
          key: p.chavePrivadaPem,
          cert: p.certificadoPem,
          ca: autoridadesSefaz(),
          minVersion: 'TLSv1.2',
          maxVersion: 'TLSv1.2',
          headers: cabecalhosSoap(p.acao, corpo.length),
        },
        (res) => {
          const partes: Buffer[] = [];
          let tamanho = 0;
          res.on('data', (d: Buffer) => {
            tamanho += d.length;
            if (tamanho > LIMITE_DA_RESPOSTA) {
              fim({ tipo: 'incerto', motivo: 'resposta maior que 2 MB' });
              req.destroy();
              return;
            }
            partes.push(d);
          });
          res.on('end', () => {
            const status = res.statusCode ?? 0;
            // 502/503/504 vêm de um intermediário: não dá para saber se o eSocial recebeu.
            if (status === 502 || status === 503 || status === 504)
              return fim({ tipo: 'incerto', motivo: `HTTP ${status} de um intermediário` });
            fim({ tipo: 'resposta', status, corpo: Buffer.concat(partes).toString('utf8') });
          });
          res.on('error', (e: any) => fim({ tipo: 'incerto', motivo: `a resposta caiu (${String(e?.code ?? 'erro')})` }));
        },
      );
      req.on('finish', () => {
        pedidoSaiu = true;
      });
      req.on('error', (e: any) => {
        const codigo = String(e?.code ?? 'erro de rede');
        fim(pedidoSaiu ? { tipo: 'incerto', motivo: `a conexão caiu depois do envio (${codigo})` } : { tipo: 'nao_enviado', motivo: codigo });
      });
      const prazo = setTimeout(() => {
        fim(
          pedidoSaiu
            ? { tipo: 'incerto', motivo: `sem resposta em ${p.prazoTotalMs} ms` }
            : { tipo: 'nao_enviado', motivo: `não conectou em ${p.prazoTotalMs} ms` },
        );
        req.destroy();
      }, p.prazoTotalMs);
      prazo.unref?.();
      req.end(corpo);
    });
  }
}
