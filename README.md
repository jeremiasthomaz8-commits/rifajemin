# Rifa de casamento de Jeremias e Yasmin

Demonstração em português do Brasil. Inclui a seleção de números, checkout e comprovante de teste, e o painel autenticado do casal. A campanha começa com os 50 números disponíveis. Os pagamentos e o prêmio são simulados.

## Abrir a prévia

Requer Node.js 24. No terminal, abra a pasta do projeto e execute:

```powershell
npm run setup
npm start
```

Abra [a rifa](http://127.0.0.1:4173/) para ver os números. A prévia escuta somente em `127.0.0.1`. Em uma instalação nova, o comando de configuração gera os acessos do painel em `.demo/acessos.txt`. O SQLite local e a configuração ficam na pasta ignorada `.demo/`. Para encerrar o servidor em primeiro plano, pressione Ctrl+C.

A configuração padrão deixa os 50 números livres. Para criar 18 confirmações fictícias em uma cópia ainda não configurada, execute `npm run setup -- --exemplo`. O servidor aplica as migrações de `migrations/` ao abrir o banco.

A reserva padrão dura 30 minutos. Para experimentar outro tempo, defina `$env:RIFA_HOLD_MINUTES = '1'` antes de executar `npm start`. Use um valor inteiro de 1 a 120. As datas da interface usam o fuso de Brasília.

## Importar na Vercel

1. Importe o repositório na Vercel com a raiz na pasta principal do repositório. O arquivo `vercel.json` define os arquivos estáticos, a Function da API e as rotas de pedido e painel. Use Node.js 24.x.
2. Crie um **Blob privado** em **Storage** e conecte-o ao projeto em **Production**. A conexão cria `BLOB_READ_WRITE_TOKEN`. A API inicia a campanha com 50 números livres no primeiro acesso e mantém os pedidos no Blob entre deploys. Use outro Blob para um ambiente de Preview que precise funcionar com dados independentes. [Vercel Blob privado](https://vercel.com/docs/vercel-blob/private-storage)
3. Em **Settings → Environment Variables**, defina `RIFA_ADMIN_PASSWORD` com a senha compartilhada para os usuários `jeremias` e `yasmin`. Defina também `RIFA_SECRET` com um segredo aleatório e estável. No terminal, execute `node -p "require('node:crypto').randomBytes(32).toString('hex')"` para gerar um. Use as variáveis em Production e faça um novo deploy após salvá-las. [Variáveis de ambiente na Vercel](https://vercel.com/docs/environment-variables)
4. Em **Settings → Domains**, adicione `rifajemin.jeremiasthomaz.com`. Confira o CNAME exibido pela Vercel e use esse destino no provedor de DNS se ela pedir um ajuste. [Domínio personalizado na Vercel](https://vercel.com/docs/domains/set-up-custom-domain)

A API hospedada aplica a expiração pelo relógio do servidor antes de consultar ou reservar os números. O Blob usa comparação de versão para evitar sobrescrever pedidos simultâneos. Mantenha `RIFA_SECRET` estável para conservar os links privados já emitidos.

## Exercitar a demonstração

1. Na rifa, escolha números disponíveis, informe um nome fictício e gere o Pix de teste. O pedido e a reserva entram no painel com o nome informado.
2. Guarde o link privado do pedido. A página mostra o nome, o total, a referência, o tempo restante e o código simulado. O código e a ilustração de QR são inválidos em aplicativos bancários.
3. No painel, localize a referência e use **Simular** com **Confirmar pagamento de teste**. A página do pedido atualiza para o comprovante.
4. Para testar uma confirmação tardia, expire o pedido pelo painel, reserve o número em outro pedido e simule a confirmação do pedido expirado. O painel abre uma revisão e preserva a nova reserva. Ao encerrar a revisão, descreva a decisão para registrá-la na atividade.
5. Para testar o sorteio, confirme os 50 números e encerre as revisões abertas. Confira os elegíveis, confirme o sorteio e publique o resultado. O botão de entrega registra somente a simulação.

## Verificar

```powershell
npm ci
npm test
```

Os testes usam um servidor temporário, bancos em memória e um Blob de teste. Exercitam pedidos simultâneos, checkout com vários números, expiração, conciliação, reembolso, privacidade e sorteio único.
