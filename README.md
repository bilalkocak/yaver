# yaver

Localhost'ta geliştirdiğin uygulamaları tek yerden başlatmak, ortam değiştirmek ve test hesaplarıyla giriş yapmak için bir Chrome extension'ı ve küçük bir yerel agent.

Aynı uygulamayı farklı backend'lere, tenant'lara ve rollere karşı çalıştırıyorsan her seferinde `.env` dosyasını değiştirip dev server'ı yeniden başlatmak, doğru hesapla giriş yapmak ve hangi sekmenin hangi ortama baktığını akılda tutmak yorucudur. yaver bunları tek tuşa indirir.

Temel kavram **kayıt**: bir klasör, bir başlatma komutu, bir adres ve istediğin kadar env satırı. Aynı uygulamanın farklı ortamları (`Shop Admin · Acme UAT`, `Shop Admin · Globex QA`…) ayrı kayıtlardır.

## Özellikler

**Çalıştırma**

- **Başlatma ve ortam geçişi:** Kaydı başlatınca komut, env satırları ortam değişkeni olarak verilerek çalıştırılır. Aynı adreste başka bir kayıt çalışıyorsa önce o durdurulur; ortam değiştirmek tek tıktır.
- **Önce çalıştır, sonra aç:** Çalışmayan bir kaydı açmak ya da onunla giriş yapmak istediğinde boş sayfa yerine bir başlatma ekranı gelir: adımlar, geçen süre ve uygulamanın canlı log'u. Uygulama hazır olunca sekme kendiliğinden uygulamaya geçer (hesap seçtiysen giriş de yapılır). Aynı portta başka bir kayıt çalışıyorsa önce sorulur: onu durdurup bunu başlatmak, ikisini ayrı portlarda çalıştırmak ya da vazgeçmek.
- **Ayrı portta başlatma:** Bir ortam 3000'de çalışırken diğerini kapatmadan **+ Ayrı portta** ile boştaki ilk portta (3001, 3002…) başlatabilirsin. Port varsayılan olarak `PORT` ortam değişkeniyle verilir (Next.js, CRA); Vite gibi projeler için kayıt ayarlarında "komuta argüman ekle" (`--port {port}`) seçilir.
- **Turborepo desteği:** turbo 2.x'in `turbo.json`'da tanımlanmayan env'leri uygulamaya geçirmediğini algılar ve tek tıkla düzeltme önerir.

**Gezinme**

- **Yan panel:** yaver ikonuna (ya da `Alt+Y`) basınca yaver tarayıcının sağında sabit bir yan panelde açılır; ekran sayfa ve yaver olarak bölünür. Panel sekmeler arasında açık kalır, aktif sekme bir kayda aitse o kayıt kendiliğinden seçilir. Tekrar tıklayınca kapanır. Chrome 116 ve sonrası gerekir.
- **Terminal (komut satırı):** Yan panelde (`Alt+Y`) ya da yeni sekmede `/` yaz: kayıtlar listelenir, **Tab** ile tamamlanır, **↵** ile açılır. İkinci adımda hesap ya da eylem seçebilirsin: `/shop-acme-admin-qa /system-admin` ↵ o hesapla giriş yapar; `/başlat`, `/durdur`, `/ayrı-port`, `/network`, `/log` da var. `/` olmadan yazarsan serbest arama yapılır (↵ giriş, ⇧↵ başlat). Genel komutlar: `/hepsini-durdur`, `/ayarlar`, `/network`.
- **Yeni sekme launcher'ı:** Her yeni sekmede tüm kayıtlar kart olarak görünür; durum, başlat/durdur, hesaplar, linkler ve network sayacı tek ekranda.
- **Sayfa bandı:** Uygulama sekmesinde üstte kayıt renginde çizgi, sol altta kayıt adı, sekme başlığında `[Acme UAT]` ön eki görünür. UAT gibi riskli ortamları kırmızıya boyayıp yanlış sekmede iş yapmayı önlersin.
- **Hızlı linkler:** Her kayda Swagger, Kibana, deploy sayfası gibi linkler eklenir; kartlarda, yan panelde ve terminalde (`/kayıt /swagger`) görünür.

**Giriş**

- **Otomatik giriş:** Kayda uyan hesaplar listelenir. "Giriş"e basınca site verisi temizlenir, login sayfası açılır, form doldurulup gönderilir. Tenant seçimi gibi ek alanlar da tanımlanabilir.

**Network**

- **Network kaydı:** API istekleri (`fetch` ve XHR) istek ve yanıt gövdeleriyle kaydedilir ve kayıt adıyla etiketlenir. `Alt+Shift+Y` ile açılır. Filtreleme, cURL kopyalama ve dışa aktarma vardır.
- **JSON görünümü:** Bloklar açılıp kapanır; gövde içinde arama yapılır, eşleşmeler arasında ↵ / ⇧↵ ile gezilir.
- **Karşılaştırma:** Aynı endpoint'in başka kayıtlardaki (örn. QA ve UAT) yanıtları alan alan karşılaştırılır: farklı değerler, sadece bir tarafta olan alanlar ve istersen aynı olanlar.
- **Düzenle ve tekrar gönder:** Kaydedilmiş bir isteğin metodunu, URL'sini, başlıklarını ve gövdesini düzenleyip uygulamanın kendi sekmesinden tekrar gönderirsin; cookie ve CORS davranışı uygulamanınkiyle aynıdır.

## Klavye kısayolları

| Kısayol | Windows / Linux | macOS |
| --- | --- | --- |
| yaver yan panelini aç / kapat | `Alt+Y` | `⌥Y` (Option+Y) |
| Network kayıtlarını aç (aktif kayda filtreli) | `Alt+Shift+Y` | `⌥⇧Y` (Option+Shift+Y) |

Kısayol çalışmıyorsa başka bir eklenti aynı tuşları kullanıyor olabilir ya da Chrome kısayolu atamamış olabilir. `chrome://extensions/shortcuts` adresinden kontrol edip istediğin kombinasyonu (örn. `⌘⇧Y`) atayabilirsin.

## Gereksinimler

- Chrome (ya da Chromium tabanlı bir tarayıcı)
- Node.js 18+
- macOS: klasör seçici ve açılışta otomatik başlatma için. Diğer sistemlerde agent çalışır, klasör yolunu elle yazarsın.

Build adımı ve npm bağımlılığı yok.

## Kurulum

1. Repoyu klonla ve agent'ı başlat. İlk açılışta terminale bir token yazar (`~/.yaver/token`):
   ```bash
   node agent/yaver-agent.mjs
   ```
2. `chrome://extensions` → **Geliştirici modu** → **Paketlenmemiş öğe yükle** → `extension/` klasörü.
3. Açılan Ayarlar'da **Genel** → token'ı yapıştır → **Bağlantıyı test et**.
4. **Kayıtlar** → örnekleri düzenle ya da **+ Yeni kayıt**:
   - **Ad:** ortamı da içersin, örn. `Shop User · Acme UAT`
   - **Renk:** UAT gibi riskli ortamlara kırmızı
   - **Klasör:** **Seç…** klasör penceresini açar; projedeki npm script'leri listelenir, komutu tek tıkla seçersin.
   - **Başlatma komutu:** örn. `yarn run dev:admin`
   - **Adres:** örn. `http://localhost:4201`
   - **Env satırları:** tek tek ekle, **Toplu yapıştır** ile bir `.env` içeriğini yapıştır ya da **Projedeki .env dosyasından al**. Kutucuğu kaldırılan satır gönderilmez.
   - Aynı uygulamanın başka ortamı için kartta **⧉ Çoğalt** → adı ve farklı satırları değiştir.
5. **Hesaplar** → kullanıcı adı, şifre ve hangi kayıtlarda görüneceği: "Tümü", tek tek kayıt ya da ad deseni (`*Admin*` = adında Admin geçen tüm kayıtlar).
6. **Kaydet** (⌘S).

**Agent'ı macOS açılışında kendiliğinden başlatmak için** bir kez çalıştır:

```bash
node agent/yaver-agent.mjs --install
```

Agent bundan sonra arka planda çalışır, çökerse yeniden başlar; çıktısı `~/.yaver/agent.log`'a yazılır. Kurulum anındaki `PATH` kaydedilir (yarn/npm/node bulunabilsin diye); Node'u ya da yarn'ı başka bir yere taşırsan `--install`'ı tekrar çalıştır. Durum için `--status`, kaldırmak için `--uninstall`.

## Günlük kullanım

1. `Alt+Y` ya da yeni sekme → kayıt adından birkaç kelime yaz (`globex qa`).
2. ⇧↵ başlat. Hazır olunca sekme açılır.
3. ↵ ile hesapla giriş.
4. Başka ortama geçmek için o kaydı başlat; eskisi otomatik durur.
5. `Alt+Shift+Y` ile network kayıtlarına bak.

## Gruplar

Kayıt ayarlarındaki **Grup** alanı kayıtları launcher'da ve yan panelde gruplar. Ayarlar → **Gruplar** bölümünden bir gruba ortak env satırları ve ortak linkler verilir:

- **Ortak env satırları** başlatırken kayda eklenir (örn. Shop grubundaki her kayda `VITE_SENTRY_DSN`). Kayıtta aynı anahtar varsa kaydınki geçerli olur. Kayıt kartında gruptan gelen satırlar ayrıca görünür; **Bu kayıtta değiştir** ile o kayda özel değer verilir.
- **Ortak linkler** gruptaki kayıtların kartında, yan panelde ve terminalde, kaydın kendi linklerinin ardından görünür. Kayıtta aynı adda ya da aynı adreste link varsa kaydınki geçerli olur.
- **Kayıt seçici:** Her ortak env satırı ve link varsayılan olarak gruptaki tüm kayıtlara gider. Yanındaki seçiciyle sadece bazı kayıtlara verilebilir. Böylece aynı adda birden fazla link tanımlanır: örn. Initech kayıtlarına bir **Deployment**, Globex kayıtlarına başka bir **Deployment**.
- Grup adını buradan değiştirirsen gruptaki tüm kayıtlar da yeni adı alır.

## Config

Ayarlar formlardan düzenlenir ama arkada tek bir JSON olarak saklanır. Ayarlar → **JSON** bölümünden doğrudan da düzenlenebilir:

```jsonc
{
  "profiles": [{
    "id": "shop-user-acme-uat",
    "name": "Shop User · Acme UAT",
    "group": "Shop",
    "color": "#dc2626",
    "cwd": "~/projects/shop",
    "command": "yarn run dev:user",
    "url": "http://localhost:4201",
    "env": [
      { "key": "VITE_API_URL", "value": "https://acme-uat-api.ornek.com" },
      { "key": "VITE_DEBUG", "value": "true", "off": true }
    ],
    "links": [{ "label": "Kibana", "url": "https://kibana.ornek.com" }],
    "login": { "path": "/login" }
  }],
  "groups": {
    "Shop": {
      "env": [{ "key": "VITE_SENTRY_DSN", "value": "..." }],
      "links": [
        { "label": "Swagger", "url": "https://shop-api.ornek.com/swagger" },
        { "label": "Deployment", "url": "https://git.ornek.com/shop/initech/deploy", "profiles": ["shop-initech-admin-dev", "shop-initech-user-dev"] },
        { "label": "Deployment", "url": "https://git.ornek.com/shop/globex/deploy", "profiles": ["shop-globex-admin-dev", "shop-globex-user-dev"] }
      ]
    }
  },
  "accounts": [
    { "id": "ortak-user", "label": "Ortak kullanıcı", "username": "...", "password": "...", "profiles": ["*User*"] }
  ],
  "network": { "include": ["*"], "exclude": ["..."], "maxEntries": 2000, "maxBodyKB": 100, "redactHeaders": [] },
  "agent": { "url": "http://127.0.0.1:7777", "token": "..." },
  "ui": { "banner": true, "topLine": true, "titlePrefix": true }
}
```

- **Env satırları** komuta ortam değişkeni olarak verilir. Vite ve CRA bunları projedeki `.env` dosyalarının önünde tutar, yani yaver'deki değer kazanır.
- **Turborepo:** Komut turbo üzerinden çalışıyorsa turbo 2.x, `turbo.json`'da tanımlanmayan env'leri uygulamaya geçirmez (Next.js'te sadece `NEXT_PUBLIC_*` geçer). yaver bunu algılar: kaydın Çalıştırma bölümünde uyarı ve tek tıkla düzeltme çıkar (**Turbo'yu atla** → `yarn workspace admin dev`, ya da **`--env-mode=loose` ekle**); başlatırken log'a da uyarı yazılır.
- **Giriş ek alanları** (örn. tenant seçimi) değerde env adlarını yer tutucu olarak kullanabilir: `{VITE_TENANT}`.
- **Takımla paylaşım:** Ayarlar → **Dışa aktar (şifresiz)**. İçe aktarırken boş gelen şifreler aynı `id`'li mevcut hesaplardan doldurulur.

## Güvenlik ve sınırlar

- Agent sadece `127.0.0.1:7777`'yi dinler, her istekte token ister ve web sayfalarından gelen istekleri reddeder. Agent kapatılınca (Ctrl+C) onun başlattığı uygulamalar da durur.
- Şifreler ve env değerleri `chrome.storage.local` içinde şifrelenmeden durur. Sadece geliştirme ve test değerleri için kullan.
- Girişten önce site verisi temizlenir. Cookie'ler porta değil host'a bağlı olduğu için `localhost`'taki cookie'ler tüm uygulamalar için silinir. İstemiyorsan kaydın "Girişten önce temizle" listesinden `cookies`'i kaldır.
- Bir adreste birden fazla kayıt tanımlıysa yaver hangisinin çalıştığını agent'tan öğrenir. Uygulamayı yaver dışında başlattıysan yan panelde **Bu kayıt olarak işaretle** ile söyleyebilirsin.
- SSO/Keycloak gibi başka bir domain'e yönlendiren girişler şimdilik desteklenmiyor.
- Network kaydı sayfanın `fetch` ve `XMLHttpRequest` çağrılarını dinler. WebSocket, SSE ve tarayıcının eklediği başlıklar (cookie gibi) kaydedilmez.
- Yeni sekmede imleç adres çubuğunda başlar; sayfaya tıklayınca ya da `/` tuşuna basınca arama kutusuna geçilir. Launcher'ı istemezsen `manifest.json` içinden `chrome_url_overrides` satırını sil.

## Proje yapısı

```
extension/   Chrome MV3 extension (build adımı yok)
  background.js   agent ile konuşma, giriş, network kaydı
  lib/            config modeli, terminal, arama, yardımcılar
  options/        Ayarlar sayfası
  popup/          yan panel ve terminal
  newtab/         yeni sekme launcher'ı ve başlatma ekranı
  network/        network kayıtları, JSON görünümü, karşılaştırma
  content/        sayfa bandı, otomatik giriş, fetch/XHR dinleyicisi
agent/       yaver-agent: süreçleri başlatan, klasör seçtiren bağımlılıksız Node servisi
dev/         Chrome dışında extension sayfalarını deneme ortamı
```

## Geliştirme

`dev/` klasöründeki sayfalar `chrome.*` API'lerini taklit ederek extension sayfalarını normal bir sekmede denemeyi sağlar:

```bash
python3 -m http.server 8765
```

- `http://localhost:8765/dev/run.html?page=popup/popup.html` (ayrıca `options/options.html`, `network/network.html`, `newtab/newtab.html`)
- `http://localhost:8765/dev/login.html`: otomatik giriş ve sayfa bandı
- `http://localhost:8765/dev/net-test.html`: gerçek `fetch`/XHR istekleri atar ve kaydeder

Extension'da değişiklik yaptıktan sonra `chrome://extensions`'ta ↻ ile yenile. Agent'ta değişiklik yaptıktan sonra agent'ı yeniden başlat.

## Yol haritası

- JWT görüntüleyici (rol, claim'ler, kalan süre)
- Master parola ile şifrelenmiş hesap ve env deposu
- SSO/Keycloak yönlendirmeli girişler
- Network: aynı isteği başka bir kayıtta tekrar gönderme

## Lisans

[MIT](LICENSE). Gömülü fontlar (Space Grotesk ve Space Mono, `extension/fonts/`) SIL Open Font License 1.1 ile lisanslıdır; lisans metinleri aynı klasörde.
