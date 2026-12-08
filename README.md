# Presentes de casamento de Jeremias e Yasmin

A página de presentes oferece 50 cotas de R$ 20. O Checkout Transparente do Mercado Pago cria uma cobrança Pix para o total das cotas escolhidas e retorna o QR Code, o código Pix Copia e Cola e o link oficial de pagamento. A atribuição de todos os números ocorre em uma transação após a confirmação da cobrança. Se outra pessoa já tiver recebido uma das cotas, o sistema solicita ao Mercado Pago a devolução do valor integral.

O casal cadastra a lista de convidados em `/painel`. Cada convidado da lista tem a mesma chance, independentemente de contribuir com um presente.

## Configurar o Mercado Pago

1. Crie ou abra a aplicação de **Checkout Transparente com Orders API** no painel do Mercado Pago. Ative as credenciais de produção para a conta recebedora. [Configuração oficial do Pix](https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/payment-integration/websites/pix)
2. Configure um webhook de produção para o evento **Order (Mercado Pago)**. A URL padrão termina em `/api/mercado-pago/webhook` e usa a assinatura do Mercado Pago. Outra opção é registrar um endereço privado nesse mesmo caminho, com um segmento final de 64 caracteres hexadecimais aleatórios. A URL privada permite consultar apenas pedidos já vinculados. Em ambos os casos, a integração consulta a ordem pela API autenticada antes de confirmar um pedido. [Notificações de Orders](https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/notifications)
3. Grave `MP_ACCESS_TOKEN` como variável sensível de **Production** na Vercel. Configure também `MP_WEBHOOK_SECRET` com a assinatura ou `MP_WEBHOOK_ROUTE_TOKEN` com o segmento secreto do endereço privado usado no painel do Mercado Pago. Faça um novo deploy após salvar.
4. Confira que o checkout abre no domínio configurado e que o link do pedido exibe a cobrança do Mercado Pago. O painel oferece a ação **Consultar** para reconciliar pedidos pendentes, em análise ou em devolução.

O ambiente de produção usa Node.js 24 e o Blob privado conectado ao projeto. A Vercel injeta `BLOB_READ_WRITE_TOKEN`. `RIFA_ADMIN_PASSWORD` protege o painel dos usuários `jeremias` e `yasmin`, e `RIFA_SECRET` assina os links privados. Mantenha esse segredo estável para preservar os links já emitidos.

## Usar o painel do casal

1. Em **Pedidos de presente**, acompanhe o nome informado, as cotas, o valor e o estado da cobrança.
2. Em **Sorteio gratuito dos convidados**, cole a lista completa de convidados, um nome por linha, e adicione os nomes.
3. No dia do casamento, use **Sortear convidados**. O painel exibe o nome da pessoa sorteada. **Publicar resultado** mostra o código vencedor na página do sorteio.

## Executar localmente

```powershell
npm ci
npm run setup
npm start
```

Node.js 24 executa a aplicação em `http://127.0.0.1:4173/`. A configuração local cria `.demo/acessos.txt` e o SQLite local. A página exibe a disponibilidade das cotas e o painel funciona enquanto o Pix aguarda configuração.

`npm test` verifica a concorrência entre pedidos, a confirmação autenticada, a devolução integral e o sorteio gratuito em armazenamento isolado, com respostas simuladas do provedor.
