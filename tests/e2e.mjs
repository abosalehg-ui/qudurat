// اختبار تكامل متصفح واحد يغطي أهم مسارات المستخدم على Chromium:
// فتح → تدريب → إجابة → تحديث واستئناف الجلسة → تحدٍّ يومي → شاشة النتيجة،
// مع التحقق من أرقام التقدم بعد كل خطوة (لا من ظهور الشاشات فقط)، ثم لوحة
// التحكم: إعداد كلمة المرور ودورة تصدير/استيراد CSV. ثم على جوال بلمس حقيقي،
// وحالات تحتاج أكثر من تبويب أو جهاز: إغلاق التبويب، ووقت انتهى أثناء الغياب.
//
// التشغيل: npm run test:e2e
// يحتاج حزمة playwright ومتصفح Chromium وقت التشغيل فقط — لا يضيف أي
// اعتمادية دائمة للمشروع (CI يثبّتها بـ--no-save؛ انظر check-questions.yml).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';

const root = normalize(fileURLToPath(new URL('..', import.meta.url)));
const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.woff2': 'font/woff2'
};

// خادم ملفات ثابتة بسيط — التطبيق يشترط مصدراً حقيقياً (CSP + Service Worker)
const server = createServer(async (req, res) => {
    try {
        const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
        const file = normalize(join(root, urlPath === '/' ? 'index.html' : urlPath.slice(1)));
        if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
        const body = await readFile(file);
        res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
        res.end(body);
    } catch {
        res.writeHead(404);
        res.end();
    }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

let passed = 0;
// قراءة عدّاد من كائن التقدم داخل الصفحة (متغير عام في app.js)
const progressOf = (page, field) => page.evaluate(f => userProgress[f] || 0, field);
async function expectProgress(page, field, expected) {
    const actual = await progressOf(page, field);
    if (actual !== expected) throw new Error(`${field}: المتوقع ${expected} والفعلي ${actual}`);
}
async function step(name, fn) {
    await fn();
    passed++;
    console.log(`✓ ${name}`);
}

// CHROMIUM_PATH يسمح باستخدام Chromium مثبت مسبقاً بدل تنزيل نسخة Playwright
const browser = await chromium.launch({
    args: ['--no-sandbox'],
    executablePath: process.env.CHROMIUM_PATH || undefined
});
try {
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);

    await step('الفتح: الرئيسية تعرض عدّاد أسئلة غير صفري', async () => {
        await page.goto(base + '/');
        await page.waitForFunction(() =>
            Number(document.getElementById('totalQuestions').textContent) > 0);
    });

    await step('التنقّل: صفحة القسم اللفظي تُفعَّل من شريط التنقل', async () => {
        await page.click('.nav-link[data-page="verbal"]');
        await page.waitForSelector('#page-verbal.active');
    });

    await step('التدريب: بدء فئة التناظر يعرض سؤالاً بأربعة خيارات', async () => {
        await page.click('#page-verbal [data-action="practice"][data-subcategory="analogy"]');
        await page.waitForSelector('#page-practice.active');
        await page.waitForFunction(() =>
            document.querySelectorAll('#questionContainer .option').length === 4);
    });

    await step('الإجابة: اختيار خيار يكشف الإجابة الصحيحة والشرح', async () => {
        await page.click('#questionContainer .option');
        await page.waitForSelector('#questionContainer .option.correct');
        await page.waitForSelector('#explanationBox.show');
        // التدريب الحر يُحتسب لحظة الإجابة، لا عند بلوغ آخر سؤال في الفئة
        await expectProgress(page, 'questionsAnswered', 1);
        await expectProgress(page, 'streak', 1);
    });

    await step('الاستئناف: تحديث الصفحة يعرض حوار الاستئناف ويعيد الجلسة بحالتها', async () => {
        await page.reload();
        await page.waitForSelector('#confirmModal.show');
        await page.click('#confirmOkBtn');
        await page.waitForSelector('#page-practice.active');
        // الإجابة المكشوفة قبل التحديث ما زالت مكشوفة بعد الاستئناف
        await page.waitForSelector('#questionContainer .option.correct');
        // والاستئناف لا يحتسبها مرة ثانية
        await expectProgress(page, 'questionsAnswered', 1);
    });

    await step('الرجوع: زر العودة يخرج من التدريب إلى صفحة القسم', async () => {
        await page.click('#practiceBackBtn');
        await page.waitForSelector('#page-verbal.active');
        await page.click('.nav-link[data-page="home"]');
        await page.waitForSelector('#page-home.active');
    });

    await step('التحدي اليومي: خمسة أسئلة تنتهي بشاشة النتيجة', async () => {
        await page.click('[data-action="start-daily"]');
        await page.waitForSelector('#page-practice.active');
        for (let i = 0; i < 5; i++) {
            await page.waitForFunction(() =>
                document.querySelectorAll('#questionContainer .option').length === 4);
            await page.click('#questionContainer .option');
            await page.waitForSelector('#questionContainer .option.selected');
            if (i < 4) await page.click('#nextBtn');
            else await page.click('#finishBtn:not(.is-hidden)');
        }
        await page.waitForSelector('#page-results.active');
        const score = await page.textContent('.results-score .score-value');
        if (!/^\d+%$/.test(score.trim())) throw new Error(`نتيجة غير متوقعة: «${score}»`);
        await expectProgress(page, 'questionsAnswered', 6);
        await expectProgress(page, 'dailyChallengesCompleted', 1);
    });

    await step('تدريب بلا إجابات: الإنهاء متاح من أول سؤال ولا يُحتسب شيئاً', async () => {
        await page.click('.nav-link[data-page="quant"]');
        await page.waitForSelector('#page-quant.active');
        await page.click('#page-quant [data-action="practice"][data-subcategory="ratio"]');
        await page.waitForSelector('#page-practice.active');
        await page.click('#finishBtn:not(.is-hidden)');
        await page.waitForSelector('#page-quant.active');
        await expectProgress(page, 'questionsAnswered', 6);
    });

    await step('لوحة التحكم: إعداد كلمة المرور لا يُبقيها في الـDOM', async () => {
        await page.evaluate(() => { location.hash = 'admin'; });
        await page.waitForSelector('#passwordModal.show');
        await page.fill('#passwordInput1', 'e2e-pass-2026');
        await page.fill('#passwordInput2', 'e2e-pass-2026');
        await page.press('#passwordInput2', 'Enter');
        await page.waitForSelector('#page-admin.active');
        const leaked = await page.evaluate(() =>
            document.documentElement.outerHTML.includes('e2e-pass-2026')
            || document.getElementById('passwordInput1').value
            || document.getElementById('passwordInput2').value);
        if (leaked) throw new Error('كلمة المرور ما زالت في الـDOM بعد الإعداد');
    });

    await step('CSV: تصدير ثم استيراد الملف نفسه لا يكرر الأسئلة', async () => {
        await page.click('[data-action="admin-tab"][data-tab="tools"]');
        const before = await page.evaluate(() => questionsDB.length);
        const [download] = await Promise.all([
            page.waitForEvent('download'),
            page.click('[data-action="export-csv"]')
        ]);
        const csvPath = await download.path();
        await page.setInputFiles('#importCsvInput', csvPath);
        // ننتظر رسالة نتيجة الاستيراد نفسها لا مجرد انتهاء الانشغال
        await page.waitForSelector('.toast:has-text("لا جديد في الملف")');
        const after = await page.evaluate(() => questionsDB.length);
        const ids = await page.evaluate(() => new Set(questionsDB.map(q => q.id)).size);
        if (after !== before) throw new Error(`عدد الأسئلة تغيّر من ${before} إلى ${after}`);
        if (ids !== after) throw new Error('توجد معرّفات مكررة بعد الاستيراد');
    });

    // ---------- جهاز آخر وتبويبات متعددة ----------
    const customQuestion = text => ({
        id: undefined, section: 'verbal', subcategory: 'analogy', difficulty: 'easy', text,
        options: ['أول', 'ثانٍ', 'ثالث', 'رابع'], correct: 0, explanation: 'شرح السؤال', context: null, custom: true
    });
    const addCustom = (target, q) => target.evaluate(question => {
        const added = { ...question, id: nextQuestionId() };
        userContent.customQuestions.push(added);
        rebuildDB();
        saveData();
        return added.id;
    }, q);
    const importCSV = (target, body) => target.setInputFiles('#importCsvInput',
        { name: 'q.csv', mimeType: 'text/csv', buffer: body });
    const openPage = async (options = {}) => {
        const context = await browser.newContext(options);
        const p = await context.newPage();
        p.setDefaultTimeout(15000);
        await p.goto(base + '/');
        await p.waitForFunction(() => Number(document.getElementById('totalQuestions').textContent) > 0);
        return { context, page: p };
    };
    const assert = (ok, message) => { if (!ok) throw new Error(message); };

    await step('CSV بين جهازين: ملف معلم يُضاف ولا يمسح سؤال معلم آخر', async () => {
        const a = await openPage();
        const b = await openPage();
        await addCustom(a.page, customQuestion('سؤال المعلم الأول'));
        await addCustom(b.page, customQuestion('سؤال المعلم الثاني'));
        const csv = await a.page.evaluate(() => [CSV_HEADERS.join(','),
            ...userContent.customQuestions.map(q => questionToCSVRow(q).map(escapeCSV).join(','))].join('\n'));
        await importCSV(b.page, Buffer.from(csv));
        await b.page.waitForFunction(() => userContent.customQuestions.length === 2);

        // ملف مصحح من الجهاز الأول: يحدّث بعد التأكيد فقط، والإلغاء لا يغيّر شيئاً
        const fixed = Buffer.from(csv.replace('سؤال المعلم الأول', 'سؤال المعلم الأول مصحح'));
        const texts = () => b.page.evaluate(() => userContent.customQuestions.map(q => q.text).join('|'));
        await importCSV(b.page, fixed);
        await b.page.waitForSelector('#confirmModal.show');
        await b.page.click('#confirmCancelBtn');
        assert(!(await texts()).includes('مصحح'), 'الإلغاء لم يمنع الاستبدال');
        await importCSV(b.page, fixed);
        await b.page.waitForSelector('#confirmModal.show');
        await b.page.click('#confirmOkBtn');
        await b.page.waitForFunction(() => userContent.customQuestions.some(q => q.text.includes('مصحح')));
        assert((await texts()).split('|').length === 2, 'التصحيح أُضيف مكرراً');
        await a.context.close();
        await b.context.close();
    });

    await step('CSV من Excel: ترميز Windows-1256 وفاصل «;» يُقرآن بعربية سليمة', async () => {
        const { context, page: p } = await openPage();
        // «سؤال» بترميز Windows-1256
        const arabic = Buffer.from([0xD3, 0xC4, 0xC7, 0xE1]);
        await importCSV(p, Buffer.concat([
            Buffer.from('section;subcategory;difficulty;text;optionA;optionB;optionC;optionD;correct\r\nverbal;analogy;easy;'),
            arabic, Buffer.from(';a;b;c;d;1\r\n')
        ]));
        await p.waitForFunction(() => userContent.customQuestions.length === 1);
        const text = await p.evaluate(() => userContent.customQuestions[0].text);
        assert(text === 'سؤال', `النص المستورد تالف: «${text}»`);
        await context.close();
    });

    await step('ترقية: معرّف قديم (505) يُنقل للنطاق المخصص ويبقى محفوظاً', async () => {
        const { context, page: p } = await openPage();
        await p.evaluate(q => {
            userContent.customQuestions.push({ ...q, id: 505 });
            userProgress.savedQuestions = [505];
            saveData();
        }, customQuestion('سؤال قديم'));
        await p.reload();
        await p.waitForFunction(() => userContent.customQuestions.length === 1);
        const ok = await p.evaluate(() => isCustomId(userContent.customQuestions[0].id)
            && userProgress.savedQuestions[0] === userContent.customQuestions[0].id);
        assert(ok, 'لم يُنقل المعرّف أو انقطع ربط المحفوظات');
        await context.close();
    });

    await step('إغلاق التبويب: الجلسة تُستأنف في تبويب جديد، ولا تُعرض وهي جارية في آخر', async () => {
        const { context, page: first } = await openPage();
        await first.evaluate(() => startPractice('verbal', 'analogy'));
        await first.click('#questionContainer .option');
        const second = await context.newPage();
        await second.goto(base + '/');
        await second.waitForTimeout(900); // أطول من مهلة انتظار القفل
        assert(!(await second.$('#confirmModal.show')), 'عُرض استئناف جلسة جارية في تبويب آخر');
        await second.close();
        await first.close();
        const third = await context.newPage();
        await third.goto(base + '/');
        await third.waitForSelector('#confirmModal.show');
        await third.click('#confirmOkBtn');
        await third.waitForSelector('#questionContainer .option.correct');
        await context.close();
    });

    await step('تبويبان: تقدم أحدهما يصل الآخر ولا يُمحى', async () => {
        const { context, page: first } = await openPage();
        const second = await context.newPage();
        await second.goto(base + '/');
        await second.waitForFunction(() => questionsDB.length > 0);
        await first.evaluate(() => { userProgress.questionsAnswered = 20; saveData(); });
        await second.waitForFunction(() => userProgress.questionsAnswered === 20);
        await context.close();
    });

    await step('اختبار انتهى وقته أثناء الغياب يُصحَّح بإجاباته، ثم تُراجع أخطاؤه', async () => {
        const { context, page: p } = await openPage();
        await p.evaluate(() => {
            startTest(testsDB[0].id);
            const q = currentSession.questions[0];
            currentSession.answers[0] = (q.correct + 1) % 4;
            currentSession.startTime -= currentSession.timeLimit + 3600000;
            persistSession();
        });
        const total = await p.evaluate(() => currentSession.questions.length);
        await p.reload();
        await p.waitForSelector('#page-results.active');
        await expectProgress(p, 'questionsAnswered', 1);
        await p.click('[data-action="review-mistakes"]');
        const cards = await p.locator('#reviewContainer .question-container').count();
        assert(cards === total, `المراجعة تعرض ${cards} من ${total}`);
        assert(await p.locator('#reviewContainer .option.wrong').count() === 1, 'إجابة الطالب الخاطئة غير معلّمة');
        await context.close();
    });

    await step('انتهاء الوقت وحوار الإنهاء مفتوح لا يستبدل النتيجة بصفر', async () => {
        const { context, page: p } = await openPage();
        await p.evaluate(() => {
            startTest(testsDB[0].id);
            currentSession.answers = currentSession.questions.map(q => q.correct);
            currentSession.answers[1] = null;
            persistSession();
            renderQuestion();
        });
        await p.evaluate(() => gotoQuestion(currentSession.questions.length - 1));
        await p.click('#finishBtn');
        await p.waitForSelector('#confirmModal.show');
        await p.evaluate(() => { currentSession.startTime -= currentSession.timeLimit; });
        await p.waitForSelector('#page-results.active');
        await p.waitForSelector('#confirmModal.show', { state: 'hidden' });
        const score = parseInt(await p.textContent('.results-score .score-value'), 10);
        assert(score > 80, `النتيجة ${score}%`);
        const recorded = await p.evaluate(() => userProgress.testResults.length);
        assert(recorded === 1, `سُجّل الاختبار ${recorded} مرة`);
        await context.close();
    });

    await step('ملف JSON خبيث لا يحقن عناصر في الصفحة', async () => {
        const { context, page: p } = await openPage();
        await p.evaluate(() => {
            const evil = '<img id="injected" src="x">';
            userProgress = sanitizeProgress({ dailyChallenge: { date: getTodayKey(), completed: true, correct: evil, total: evil } });
            renderAll();
        });
        assert(!(await p.$('#injected')), 'حُقن عنصر من بيانات التقدم');
        await context.close();
    });

    await step('كلمة المرور: إلغاء التغيير يُبقي القديمة', async () => {
        const hash = await page.evaluate(() => localStorage.getItem('qudurat_admin_pwd'));
        assert(hash, 'لا توجد كلمة مرور أصلاً');
        page.evaluate(() => changeAdminPassword()).catch(() => { /* يُغلق مع الصفحة */ });
        await page.waitForSelector('#confirmModal.show, #passwordModal.show');
        if (await page.$('#confirmModal.show')) {
            await page.click('#confirmOkBtn');
            await page.waitForSelector('#passwordModal.show');
        }
        await page.evaluate(() => resolvePassword(null));
        const after = await page.evaluate(() => localStorage.getItem('qudurat_admin_pwd'));
        assert(after === hash, 'الإلغاء محا كلمة المرور');
    });

    // ---------- جوال: لمس حقيقي ----------
    await step('جوال: زر «التالي» يستجيب للمس في أي موضع من الشاشة', async () => {
        const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
        const { context, page: p } = await openPage(iphone);
        await p.evaluate(() => startPractice('quant', 'ratio'));
        await p.tap('#questionContainer .option');
        await p.waitForSelector('#explanationBox.show');
        // نضع مركز الزر عند ارتفاعات مختلفة، ومنها شريط الأزرار العائمة أسفل الشاشة
        const height = p.viewportSize().height;
        for (const fromBottom of [40, 80, 200]) {
            const before = await p.evaluate(() => currentSession.currentIndex);
            const spot = await p.evaluate(y => {
                document.getElementById('questionContainer').style.minHeight = '1200px';
                const btn = document.getElementById('nextBtn');
                const top = () => { const r = btn.getBoundingClientRect(); return r.top + r.height / 2; };
                window.scrollBy({ top: top() - y, behavior: 'instant' });
                const r = btn.getBoundingClientRect();
                return { x: r.left + r.width / 2, y: top() };
            }, height - fromBottom);
            assert(Math.abs(spot.y - (height - fromBottom)) < 3, `تعذّر وضع الزر عند ${fromBottom}px من الأسفل`);
            await p.touchscreen.tap(spot.x, spot.y);
            await p.waitForFunction(i => currentSession.currentIndex === i + 1, before, { timeout: 3000 });
        }
        const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert(overflow <= 0, `تمرير أفقي بمقدار ${overflow}px`);
        await context.close();
    });

    console.log(`\n✓ نجحت كل خطوات اختبار التكامل (${passed})`);
} catch (err) {
    console.error(`\n❌ فشل اختبار التكامل بعد ${passed} خطوة ناجحة:`);
    console.error(err);
    process.exitCode = 1;
} finally {
    await browser.close();
    server.close();
}
