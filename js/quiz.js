// משתנים גלובליים לשעשועון
let currentQuestions = [];
let userAnswers = [];
let currentQuestionIndex = 0;
let currentUserDetails = null;
let quizCatalog = { weeks: [], shuffle: false };
let quizSession = null;

const LS_QUIZ_SOUND_MUTED = 'kibudQuizSoundMuted';
let quizBackgroundAudio = null;
let questionTransitioning = false;

function getQuizSounds() {
    const s = (CONFIG.quiz && CONFIG.quiz.sounds) || {};
    return {
        good: s.good || 'assets/sound/good.mp3',
        next: s.next || 'assets/sound/next.mp3',
        applause: s.applause || 'assets/sound/applause.mp3',
        background: s.background === undefined ? 'assets/sound/correctAns.mp3' : s.background,
        backgroundVolume: typeof s.backgroundVolume === 'number' ? s.backgroundVolume : 0.14,
        sfxVolume: typeof s.sfxVolume === 'number' ? s.sfxVolume : 0.75
    };
}

function isQuizAudioMuted() {
    return localStorage.getItem(LS_QUIZ_SOUND_MUTED) === '1';
}

function setQuizAudioMuted(muted) {
    localStorage.setItem(LS_QUIZ_SOUND_MUTED, muted ? '1' : '0');
    syncQuizSoundToggleUI();
    if (muted) {
        stopQuizBackground();
    } else {
        tryStartQuizBackground();
    }
}

function syncQuizSoundToggleUI() {
    const btn = document.getElementById('quizSoundToggle');
    if (!btn) return;
    const muted = isQuizAudioMuted();
    btn.classList.toggle('is-muted', muted);
    btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    btn.setAttribute('aria-label', muted ? 'הפעלת קול' : 'השתקת קול');
}

function playQuizSfx(type) {
    if (isQuizAudioMuted()) return;
    const s = getQuizSounds();
    const map = { good: s.good, next: s.next, applause: s.applause };
    const src = map[type];
    if (!src) return;
    const a = new Audio(src);
    a.volume = s.sfxVolume;
    a.play().catch(() => {});
}

function stopQuizBackground() {
    if (!quizBackgroundAudio) return;
    try {
        quizBackgroundAudio.pause();
        quizBackgroundAudio.removeAttribute('src');
        quizBackgroundAudio.load();
    } catch (e) {
        /* ignore */
    }
    quizBackgroundAudio = null;
}

function tryStartQuizBackground() {
    if (isQuizAudioMuted()) return;
    const section = document.getElementById('quiz-section');
    if (!section || section.classList.contains('hidden') || section.style.display === 'none') return;
    if (!currentQuestions.length) return;

    const s = getQuizSounds();
    if (!s.background) return;

    stopQuizBackground();
    const a = new Audio();
    a.src = s.background;
    a.loop = true;
    a.volume = s.backgroundVolume;
    quizBackgroundAudio = a;
    a.play().catch(() => {});
}

function initQuizSoundToggle() {
    const btn = document.getElementById('quizSoundToggle');
    if (!btn) return;
    syncQuizSoundToggleUI();
    btn.addEventListener('click', () => setQuizAudioMuted(!isQuizAudioMuted()));
}

function prefersQuizReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function goToQuestion(newIndex) {
    if (questionTransitioning) return;
    if (newIndex < 0 || newIndex >= currentQuestions.length) return;
    saveCurrentAnswer();
    if (newIndex === currentQuestionIndex) return;

    const runPaint = () => {
        paintQuestion(newIndex, { mode: 'instant' });
    };

    if (prefersQuizReducedMotion()) {
        currentQuestionIndex = newIndex;
        runPaint();
        return;
    }

    questionTransitioning = true;
    const surface = document.getElementById('question-container');
    const veil = document.getElementById('timeWarpVeil');
    const burst = document.getElementById('timeWarpBurst');

    playQuizSfx('next');
    if (surface) surface.classList.add('question-surface--exit');
    if (veil) veil.classList.add('time-warp-veil--on');
    if (burst) burst.classList.add('time-warp-burst--on');

    setTimeout(() => {
        currentQuestionIndex = newIndex;
        runPaint();
        if (surface) {
            surface.classList.remove('question-surface--exit');
            void surface.offsetWidth;
            surface.classList.add('question-surface--enter');
        }
        if (veil) veil.classList.remove('time-warp-veil--on');
        if (burst) burst.classList.remove('time-warp-burst--on');
        setTimeout(() => {
            if (surface) surface.classList.remove('question-surface--enter');
            questionTransitioning = false;
        }, 500);
    }, 420);
}

async function startQuiz(userDetails) {
    if (!quizSession && !(await quizIsOpen())) {
        window.location.href = 'quiz-unavailable.html';
        return;
    }

    if (!userDetails || !userDetails.userName || !userDetails.branch || !userDetails.phone) {
        showModal({
            title: 'שגיאת טופס',
            message: 'אנא מלא את כל פרטי המשתמש',
            icon: 'warning'
        });
        return;
    }

    if (!userDetails.track || !userDetails.weekId) {
        showModal({
            title: 'חסרה בחירה',
            message: 'צריך לבחור מסלול לימוד ונושא.',
            icon: 'warning'
        });
        return;
    }

    // בדיקת תקינות הסניף
    if (!validateBranch(document.getElementById('branch'))) {
        showModal({
            title: 'שגיאת טופס',
            message: 'אנא בחר סניף מהרשימה',
            icon: 'warning'
        });
        return;
    }

    showLoading();
    try {
        // אם השאלות עדיין לא נטענו, נטען אותן
        const response = await fetchFromAPI('getQuestions', 'GET', {
            weekId: userDetails.weekId,
            track: userDetails.track,
            code: userDetails.code || ''
        });
        cache.questions = response.data || response;

        if (!cache.questions || cache.questions.length === 0) {
            throw new Error('לא נמצאו שאלות לנושא ולמסלול שנבחרו');
        }

        currentUserDetails = userDetails;
        currentQuestions = cache.questions.slice();
        if (quizCatalog.shuffle || (quizSession && quizSession.shuffle)) {
            currentQuestions = shuffleQuestions(currentQuestions);
        }
        userAnswers = new Array(currentQuestions.length).fill(null);
        currentQuestionIndex = 0;

        // עדכון מספר השאלות הכולל
        document.getElementById('totalQuestions').textContent = currentQuestions.length;

        // הסתרת טופס ההרשמה והצגת השעשועון
        const registrationForm = document.getElementById('registration-form');
        const quizSection = document.getElementById('quiz-section');
        
        console.log('Hiding registration form, showing quiz section');
        registrationForm.style.display = 'none';
        quizSection.style.display = 'block';
        quizSection.classList.remove('hidden');
        document.body.classList.add('quiz-running');
        const hero = document.querySelector('.quiz-hero');
        if (hero) hero.hidden = true;

        // הצגת השאלה הראשונה
        const meta = document.getElementById('quiz-meta');
        if (meta) {
            meta.textContent = [userDetails.track, (quizSession && (quizSession.topic || quizSession.weekName)) || '']
                .filter(Boolean)
                .join(' · ') || 'חידון שבועי';
        }
        document.querySelectorAll('.quiz-steps li').forEach(function (item, index) {
            item.classList.toggle('is-on', index === 2);
        });
        paintQuestion(0, { mode: 'initial' });
        tryStartQuizBackground();

        // יצירת אינדיקטורים לשאלות
        createQuestionIndicators();

    } catch (error) {
        console.error('שגיאה בהתחלת השעשועון:', error);
        showModal({
            title: 'שגיאה',
            message: error.message || 'אירעה שגיאה בטעינת השעשועון, נסה שוב בעוד כמה דקות או צור קשר עם האחראי',
            icon: 'error'
        });
    } finally {
        hideLoading();
    }
}

async function submitQuiz() {
    // שמירת התשובה האחרונה לפני הגשה
    saveCurrentAnswer();

    // בדיקה אם יש שאלות שלא נענו
    const unansweredCount = userAnswers.filter(answer => answer === null || answer === '').length;
    if (unansweredCount > 0) {
        // יצירת דיאלוג מותאם אישית
        const confirmDialogHTML = `
            <div id="confirm-dialog" class="custom-dialog">
                <div class="dialog-content">
                    <div class="dialog-header">
                        <span class="material-icons warning-icon">warning</span>
                        <h2>שאלות ללא מענה</h2>
                    </div>
                    <p>נותרו ${unansweredCount} שאלות ללא מענה. האם ברצונך להגיש את השעשועון?</p>
                    <div class="dialog-buttons">
                        <button id="cancel-submit" class="secondary-button">חזור לשעשועון</button>
                        <button id="confirm-submit" class="primary-button">הגש שעשועון</button>
                    </div>
                </div>
            </div>
        `;
        
        // הוספת הדיאלוג לדף
        document.body.insertAdjacentHTML('beforeend', confirmDialogHTML);
        
        // הוספת מאזיני אירועים לכפתורים
        document.getElementById('confirm-submit').addEventListener('click', () => {
            document.getElementById('confirm-dialog').remove();
            submitQuizToServer();
        });
        
        document.getElementById('cancel-submit').addEventListener('click', () => {
            document.getElementById('confirm-dialog').remove();
        });
        return;
    }

    submitQuizToServer();
}

var DEFAULT_CLOSING = (typeof SITE !== 'undefined' && SITE.copy && SITE.copy.quizClosing)
    ? SITE.copy.quizClosing
    : 'התשובות נקלטו בהצלחה!\nבהצלחה בהמשך הלימוד.';
var quizCopy = {
    openingShow: !!(CONFIG.quiz && CONFIG.quiz.showAnnouncement),
    openingText: (CONFIG.quiz && CONFIG.quiz.announcementText) || '',
    closingText: ''
};

function escapeQuizText(text) {
    return String(text || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\n/g, '<br>');
}

function closingMessageHtml() {
    return escapeQuizText(quizCopy.closingText || DEFAULT_CLOSING);
}

async function loadQuizCopy() {
    try {
        var result = await fetchFromAPI('getSiteSettings');
        if (!result || typeof result.openingShow !== 'boolean') return;
        quizCopy.openingShow = result.openingShow && !!String(result.openingText || '').trim();
        quizCopy.openingText = result.openingText || '';
        quizCopy.closingText = result.closingText || '';
    } catch (error) {}
}

async function submitQuizToServer() {
    showLoading();
    try {
        if (!currentUserDetails) {
            hideLoading();
            alert('לא נמצאו פרטי משתמש');
            return;
        }

        const result = await fetchFromAPI('submitQuiz', 'POST', {
            userDetails: currentUserDetails,
            answers: userAnswers,
            weekId: currentUserDetails.weekId,
            track: currentUserDetails.track,
            code: currentUserDetails.code || '',
            questionIds: currentQuestions.map(function (question) { return question.id; })
        });
        
        if (result.success) {
            // קודם נסתיר את מסך הטעינה
            hideLoading();

            playQuizSfx('applause');
            stopQuizBackground();

            // נשנה את תצוגת הדף להודעת הצלחה (אחרי רגע קצר לסאונד)
            setTimeout(() => {
            document.body.innerHTML = `
                <div class="success-page">
                    <div class="success-container">
                        <span class="material-icons success-icon">check_circle</span>
                        <h1>אשריך!</h1>
                        <p>${closingMessageHtml()}</p>
                        <button onclick="window.location.href='index.html'">חזרה לדף הבית</button>
                    </div>
                </div>
                <style>
                    .success-page {
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        min-height: 100vh;
                        background-color: #f5f5f5;
                        font-family: 'Rubik', sans-serif;
                    }
                    
                    .success-container {
                        background-color: white;
                        border-radius: 8px;
                        padding: 40px;
                        max-width: 90%;
                        width: 600px;
                        text-align: center;
                        box-shadow: 0 5px 15px rgba(0, 0, 0, 0.1);
                    }
                    
                    .success-icon {
                        font-size: 80px;
                        color: #4CAF50;
                        margin-bottom: 20px;
                    }
                    
                    .success-container h1 {
                        color: #333;
                        margin: 0 0 20px 0;
                        font-size: 32px;
                    }
                    
                    .success-container p {
                        color: #666;
                        margin-bottom: 30px;
                        line-height: 1.6;
                        font-size: 18px;
                    }
                    
                    .success-container button {
                        background-color: #1abc9c;
                        color: white;
                        border: none;
                        padding: 12px 30px;
                        border-radius: 4px;
                        font-size: 18px;
                        cursor: pointer;
                        transition: background-color 0.3s;
                    }
                    
                    .success-container button:hover {
                        background-color: #16a085;
                    }
                </style>
            `;
            }, 200);
        } else {
            throw new Error('שגיאה בהגשת השעשועון');
        }
    } catch (error) {
        console.error('שגיאה בהגשת השעשועון:', error);
        hideLoading();
        alert('שגיאה בהגשת השעשועון: ' + (error.message || 'אירעה שגיאה בהגשת השעשועון. אנא נסה שוב.'));
    }
}

function createQuestionIndicators() {
    // מחיקת אינדיקטורים קיימים אם יש
    const existingContainer = document.querySelector('.questions-status');
    if (existingContainer) {
        existingContainer.remove();
    }
    
    const container = document.createElement('div');
    container.className = 'questions-status';
    
    for (let i = 0; i < currentQuestions.length; i++) {
        const indicator = document.createElement('div');
        indicator.className = 'question-indicator';
        if (i === 0) {
            indicator.classList.add('current');
        }
        indicator.addEventListener('click', () => {
            goToQuestion(i);
        });
        container.appendChild(indicator);
    }
    
    document.querySelector('.progress-container').after(container);
}

function updateQuestionIndicators() {
    const indicators = document.querySelectorAll('.question-indicator');
    indicators.forEach((indicator, index) => {
        indicator.classList.remove('answered', 'current');
        if (userAnswers[index] !== null) {
            indicator.classList.add('answered');
        }
        if (index === currentQuestionIndex) {
            indicator.classList.add('current');
        }
    });
}

async function testAppScriptConnection() {
    showLoading();
    try {
        const result = await fetchFromAPI('testConnection');
        if (result && result.status === 'success') {
            return true;
        }
        return false;
    } catch (error) {
        console.error('שגיאה בבדיקת החיבור:', error);
        if (error.message.includes('Failed to fetch')) {
            showModal({
                title: 'שגיאת חיבור',
                message: 'לא ניתן להתחבר לשרת. אנא בדוק את החיבור לאינטרנט.',
                icon: 'wifi_off'
            });
        } else {
            showModal({
                title: 'שגיאת מערכת',
                message: 'אירעה שגיאה בהתחברות למערכת. אנא נסה שוב מאוחר יותר, אם הבעיה ממשיכה אנא צרו קשר.',
                icon: 'error'
            });
        }
        return false;
    } finally {
        hideLoading();
    }
}

// פונקציה לטעינת נתונים ברקע
async function preloadData() {
    try {
        // טעינה מקבילית של שאלות וסניפים
        const [questionsResponse, branchesResponse] = await Promise.all([
            fetchFromAPI('getQuestions'),
            fetchFromAPI('getBranches')
        ]);

        cache.questions = questionsResponse.data;
        cache.branches = branchesResponse.data;
        
        return true;
    } catch (error) {
        console.error('שגיאה בטעינת נתונים מקדימה:', error);
        return false;
    }
}

function updateBranchList(branches) {
    const input = document.getElementById('branch');
    const resultsContainer = input.parentElement.querySelector('.branch-results');

    // פונקציה לסינון והצגת תוצאות
    function filterBranches(searchText) {
        const filtered = branches.filter(branch => 
            branch.toLowerCase().includes(searchText.toLowerCase())
        );

        console.log('Filtering branches:', searchText, 'Found:', filtered.length);

        resultsContainer.innerHTML = filtered.map(branch => `
            <div class="branch-option">
                <span class="material-icons">location_on</span>
                <span class="branch-name">${branch}</span>
            </div>
        `).join('');
        
        // הצגת או הסתרת הרשימה בהתאם לתוצאות
        if (filtered.length > 0) {
            resultsContainer.style.display = 'block';
            console.log('Showing branch results');
        } else {
            resultsContainer.style.display = 'none';
            console.log('Hiding branch results');
        }
    }

    // מאזיני אירועים
    input.addEventListener('input', (e) => {
        const searchText = e.target.value.trim();
        if (searchText) {
            filterBranches(searchText);
        } else {
            resultsContainer.innerHTML = '';
        }
    });

    // בחירת סניף מהרשימה
    resultsContainer.addEventListener('click', (e) => {
        const option = e.target.closest('.branch-option');
        if (option) {
            const branchName = option.querySelector('.branch-name').textContent;
            input.value = branchName;
            resultsContainer.innerHTML = '';
            resultsContainer.style.display = 'none';
            validateBranch(input);
        }
    });

    // סגירת הרשימה בלחיצה מחוץ לאזור החיפוש
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.branch-search-container')) {
            resultsContainer.innerHTML = '';
            resultsContainer.style.display = 'none';
        }
    });
}

// וולידציה של הסניף
function validateBranch(input) {
    const branch = input.value;
    const errorElement = input.parentElement.querySelector('.error-message');
    
    if (!cache.branches) {
        return true; // נאפשר אם הנתונים עדיין לא נטענו
    }
    
    if (!cache.branches.includes(branch)) {
        input.classList.add('invalid');
        if (!errorElement) {
            const error = document.createElement('div');
            error.className = 'error-message';
            error.textContent = 'אנא בחר סניף מהרשימה';
            input.parentElement.appendChild(error);
        }
        return false;
    }
    
    input.classList.remove('invalid');
    if (errorElement) {
        errorElement.remove();
    }
    return true;
}

function initializeEventListeners() {
    // הגשת טופס ההרשמה
    document.getElementById('question-container').addEventListener('change', function (event) {
        if (event.target && event.target.matches('input[type="radio"]')) {
            document.querySelectorAll('.option').forEach(function (opt) { opt.classList.remove('is-on'); });
            const label = event.target.closest('.option');
            if (label) label.classList.add('is-on');
        }
    });

    document.getElementById('userDetailsForm').addEventListener('submit', (e) => {
        e.preventDefault();
        
        // בדיקת תקינות הסניף לפני שליחה
        const branchInput = document.getElementById('branch');
        if (!validateBranch(branchInput)) {
            return;
        }

        const formData = {
            userName: document.getElementById('userName').value,
            branch: document.getElementById('branch').value,
            phone: document.getElementById('phone').value,
            track: document.getElementById('track').value,
            weekId: document.getElementById('topic').value,
            code: quizSession && quizSession.code ? quizSession.code : ''
        };

        // שמירת הפרטים בזיכרון המקומי אם המשתמש ביקש
        if (document.getElementById('rememberMe').checked) {
            localStorage.setItem('userDetails', JSON.stringify(formData));
        } else {
            localStorage.removeItem('userDetails');
        }

        // מעבר לשעשועון
        startQuiz(formData);
    });

    // וולידציה למספר טלפון
    document.getElementById('phone').addEventListener('input', (e) => {
        const phone = e.target.value.replace(/\D/g, '');
        if (phone.length > 10) {
            e.target.value = phone.slice(0, 10);
        } else {
            e.target.value = phone;
        }
    });

    // וולידציה לשדה הסניף
    const branchInput = document.getElementById('branch');
    branchInput.addEventListener('input', () => {
        validateBranch(branchInput);
    });

    branchInput.addEventListener('blur', () => {
        validateBranch(branchInput);
    });

    // עדכון פונקציית prevQuestion לטיפול בביטול השעשועון
    document.getElementById('prevQuestion').addEventListener('click', () => {
        if (currentQuestionIndex === 0) {
            // אם זו השאלה הראשונה, נראה חלון אישור לביטול השעשועון
            // יצירת דיאלוג מותאם אישית לביטול השעשועון
            const cancelDialogHTML = `
                <div id="cancel-dialog" class="custom-dialog">
                    <div class="dialog-content">
                        <div class="dialog-header">
                            <span class="material-icons warning-icon">warning</span>
                            <h2>ביטול שעשועון</h2>
                        </div>
                        <p>האם אתה בטוח שברצונך לבטל את השעשועון?</p>
                        <div class="dialog-buttons">
                            <button id="continue-quiz" class="secondary-button">לא, המשך שעשועון</button>
                            <button id="cancel-quiz" class="primary-button">כן, בטל שעשועון</button>
                        </div>
                    </div>
                </div>
            `;
            
            // הוספת הדיאלוג לדף
            document.body.insertAdjacentHTML('beforeend', cancelDialogHTML);
            
            // הוספת מאזיני אירועים לכפתורים
            document.getElementById('cancel-quiz').addEventListener('click', () => {
                document.getElementById('cancel-dialog').remove();
                stopQuizBackground();
                // חזרה לטופס ההרשמה
                const quizSection = document.getElementById('quiz-section');
                const registrationForm = document.getElementById('registration-form');
                
                quizSection.style.display = 'none';
                quizSection.classList.add('hidden');
                registrationForm.style.display = 'block';
                registrationForm.classList.remove('hidden');
                document.body.classList.remove('quiz-running');
                const hero = document.querySelector('.quiz-hero');
                if (hero) hero.hidden = false;
                
                // איפוס נתוני השעשועון
                currentQuestions = [];
                userAnswers = [];
                currentQuestionIndex = 0;
            });
            
            document.getElementById('continue-quiz').addEventListener('click', () => {
                document.getElementById('cancel-dialog').remove();
            });
            return;
        }

        goToQuestion(currentQuestionIndex - 1);
    });
    
    document.getElementById('nextQuestion').addEventListener('click', () => {
        if (currentQuestionIndex < currentQuestions.length - 1) {
            goToQuestion(currentQuestionIndex + 1);
        }
    });
    
    document.getElementById('submitQuiz').addEventListener('click', submitQuiz);

    const quizSec = document.getElementById('quiz-section');
    if (quizSec) {
        quizSec.addEventListener('change', (e) => {
            const t = e.target;
            if (t && t.matches && t.matches('input[type="radio"]') && t.name && t.name.indexOf('q') === 0
                && t.closest('#question-container')) {
                playQuizSfx('good');
            }
        });
    }

    initQuizSoundToggle();
}

function paintQuestion(index, options = {}) {
    const mode = options.mode || 'instant';
    currentQuestionIndex = index;

    const question = currentQuestions[index];
    const container = document.getElementById('question-container');

    // עדכון סרגל התקדמות
    const progressBar = document.querySelector('.progress-bar');
    const progress = ((index + 1) / currentQuestions.length) * 100;
    progressBar.style.width = `${progress}%`;

    // עדכון מספרי השאלות
    document.getElementById('currentQuestion').textContent = index + 1;
    document.getElementById('totalQuestions').textContent = currentQuestions.length;

    // עדכון עיגולי התקדמות קיימים
    const dots = document.querySelectorAll('.progress-dot');
    dots.forEach((dot, i) => {
        dot.className = 'progress-dot';
        if (i === index) {
            dot.classList.add('active');
        }
        if (i < index) {
            dot.classList.add('completed');
        }
    });

    // עדכון אינדיקטורים
    updateQuestionIndicators();

    // הוספת ההקדמה לפני השאלות הראשונות
    let introductionHTML = '';
    if (index === 0 && CONFIG.quiz.introductionText) {
        introductionHTML = `
            <div class="quiz-introduction">
                <h3>הקדמה חשובה לשאלות הבאות</h3>
                <p>${CONFIG.quiz.introductionText}</p>
            </div>
        `;
    }

    container.innerHTML = `
        ${introductionHTML}
        <div class="question">
            <h3>${escapeQuizHtml(question.question)}</h3>
            ${question.type === 'אמריקאי' ?
        `<div class="options">
                    ${question.options.map((option) => `
                        <label class="option${userAnswers[index] === option ? ' is-on' : ''}">
                            <input type="radio" name="q${index}" value="${escapeQuizHtml(option)}" 
                                ${userAnswers[index] === option ? 'checked' : ''}>
                            <span>${escapeQuizHtml(option)}</span>
                        </label>
                    `).join('')}
                </div>` :
        `<textarea class="open-answer" rows="4">${escapeQuizHtml(userAnswers[index] || '')}</textarea>`
            }
        </div>
    `;

    // עדכון כפתורי הניווט
    const prevButton = document.getElementById('prevQuestion');
    const nextButton = document.getElementById('nextQuestion');
    const submitButton = document.getElementById('submitQuiz');

    // הסתרת הכפתורים
    if (index === 0) {
        prevButton.style.display = 'block';
        prevButton.innerHTML = `יציאה מהחידון`;
        prevButton.classList.add('cancel-button');
    } else {
        prevButton.style.display = 'block';
        prevButton.classList.remove('cancel-button');
        prevButton.innerHTML = `הקודמת`;
    }

    if (index === currentQuestions.length - 1) {
        nextButton.style.display = 'none';
    } else {
        nextButton.style.display = 'block';
        nextButton.innerHTML = `הבאה`;
    }

    submitButton.classList.toggle('hidden', index !== currentQuestions.length - 1);

    if (mode === 'initial' && container && !prefersQuizReducedMotion()) {
        requestAnimationFrame(() => {
            container.classList.add('question-surface--enter');
            setTimeout(() => {
                container.classList.remove('question-surface--enter');
            }, 500);
        });
    }
}

function showQuestion(index) {
    paintQuestion(index, { mode: 'instant' });
}

function saveCurrentAnswer() {
    const question = currentQuestions[currentQuestionIndex];
    if (!question) return;

    if (question.type === 'אמריקאי') {
        const selected = document.querySelector(`input[name="q${currentQuestionIndex}"]:checked`);
        document.querySelectorAll('.option').forEach(opt => opt.classList.remove('selected'));
        if (selected) {
            selected.closest('.option').classList.add('is-on');
            userAnswers[currentQuestionIndex] = selected.value;
        }
    } else {
        const answer = document.querySelector('.open-answer').value.trim();
        userAnswers[currentQuestionIndex] = answer;
    }

    updateQuestionIndicators();
}

// פונקציות ניווט
function nextQuestion() {
    saveCurrentAnswer();
    if (currentQuestionIndex < currentQuestions.length - 1) {
        currentQuestionIndex++;
        showQuestion(currentQuestionIndex);
    }
}

function previousQuestion() {
    saveCurrentAnswer();
    if (currentQuestionIndex > 0) {
        currentQuestionIndex--;
        showQuestion(currentQuestionIndex);
    }
}

// איפוס השעשועון
function resetQuiz() {
    currentQuestionIndex = 0;
    userAnswers = new Array(currentQuestions.length).fill(null);
    showQuestion(0);
}

// טעינת שאלות השעשועון
async function loadQuestions() {
    try {
        showLoading();
        const submitButton = document.querySelector('#userDetailsForm button[type="submit"]');
        submitButton.disabled = true;
        submitButton.classList.add('loading-button');
        submitButton.innerHTML = '<div class="spinner"></div>אנא המתן...';

        const response = await fetchFromAPI('getQuestions');
        cache.questions = response.data;
        
        hideLoading();
        submitButton.disabled = false;
        submitButton.classList.remove('loading-button');
        submitButton.innerHTML = 'להתחיל את החידון';
        
        return response.data;
    } catch (error) {
        console.error('Error loading questions:', error);
        showModal({
            title: 'שגיאה',
            message: 'אירעה שגיאה בטעינת השאלות. אנא נסה שוב מאוחר יותר.',
            icon: 'error'
        });
        const submitButton = document.querySelector('#userDetailsForm button[type="submit"]');
        submitButton.disabled = true;
        submitButton.innerHTML = 'אירעה שגיאה';
    }
}

// עדכון סרגל התקדמות
function updateProgress() {
    const progressBar = document.querySelector('.progress-bar');
    const currentQuestionSpan = document.getElementById('currentQuestion');
    const totalQuestionsSpan = document.getElementById('totalQuestions');
    
    const progress = ((currentQuestionIndex + 1) / currentQuestions.length) * 100;
    progressBar.style.width = `${progress}%`;
    
    currentQuestionSpan.textContent = currentQuestionIndex + 1;
    totalQuestionsSpan.textContent = currentQuestions.length;
    
    // עדכון עיגולי התקדמות קיימים במקום ליצור חדשים
    const dots = document.querySelectorAll('.progress-dot');
    dots.forEach((dot, index) => {
        dot.className = 'progress-dot';
        if (index === currentQuestionIndex) {
            dot.classList.add('active');
        }
        if (index < currentQuestionIndex) {
            dot.classList.add('completed');
        }
    });
}

// מעבר לשאלה הבאה
function showNextQuestion() {
    if (currentQuestionIndex < currentQuestions.length - 1) {
        currentQuestionIndex++;
        showQuestion(currentQuestionIndex);
    }
}

// מעבר לשאלה הקודמת
function showPreviousQuestion() {
    if (currentQuestionIndex > 0) {
        currentQuestionIndex--;
        showQuestion(currentQuestionIndex);
    }
}

// הצגת השאלה הנוכחית
function showCurrentQuestion() {
    showQuestion(currentQuestionIndex);
}

function shuffleQuestions(list) {
    const copy = list.slice();
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = copy[i];
        copy[i] = copy[j];
        copy[j] = tmp;
    }
    return copy;
}

function escapeQuizHtml(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function setTrack(track) {
    const select = document.getElementById('track');
    select.value = track || '';
    document.querySelectorAll('[data-track]').forEach(function (card) {
        card.classList.toggle('is-on', card.getAttribute('data-track') === select.value);
    });
    fillTopicOptions();
}

function setTopic(weekId) {
    const select = document.getElementById('topic');
    select.value = weekId || '';
    document.querySelectorAll('[data-topic]').forEach(function (card) {
        card.classList.toggle('is-on', card.getAttribute('data-topic') === select.value);
    });
}

function fillTopicOptions() {
    const track = document.getElementById('track').value;
    const topic = document.getElementById('topic');
    const cards = document.getElementById('topic-cards');
    const weeks = (quizCatalog.weeks || []).filter(function (week) {
        return track && week.tracks && week.tracks[track];
    });
    topic.innerHTML = weeks.length
        ? '<option value="">בחרו נושא</option>' + weeks.map(function (week) {
            const label = week.topic ? week.name + ' · ' + week.topic : week.name;
            return '<option value="' + week.id + '">' + escapeQuizHtml(label) + '</option>';
        }).join('')
        : '<option value="">אין נושא פתוח למסלול הזה</option>';
    if (!cards) return;
    if (!track) {
        cards.innerHTML = '<p class="quiz-choice__empty">קודם בוחרים מסלול</p>';
        return;
    }
    if (!weeks.length) {
        cards.innerHTML = '<p class="quiz-choice__empty">אין נושא פתוח למסלול הזה</p>';
        return;
    }
    cards.innerHTML = weeks.map(function (week) {
        const title = week.topic || week.name;
        const meta = week.topic ? week.name : (week.tracks[track] + ' שאלות');
        return '<button type="button" class="quiz-choice__card" data-topic="' + escapeQuizHtml(week.id) + '"><strong>' +
            escapeQuizHtml(title) + '</strong><span>' + escapeQuizHtml(meta) + '</span></button>';
    }).join('');
}

async function loadQuizChoices() {
    const params = new URLSearchParams(window.location.search);
    const code = String(params.get('code') || '').trim();
    quizCatalog = await fetchFromAPI('getQuizCatalog') || { weeks: [] };
    if (code) {
        quizSession = await fetchFromAPI('getQuizSession', 'GET', { code: code });
        if (!quizSession || !quizSession.success || !quizSession.open) {
            throw new Error((quizSession && quizSession.error) || 'הקישור לחידון הסניף לא פתוח');
        }
        setTrack(quizSession.track);
        document.getElementById('topic').innerHTML = '<option value="' + quizSession.weekId + '">' + (quizSession.topic || quizSession.weekName || 'הנושא של הסניף') + '</option>';
        document.getElementById('topic-cards').innerHTML = '<button type="button" class="quiz-choice__card is-on" data-topic="' + escapeQuizHtml(quizSession.weekId) + '" disabled><strong>' +
            escapeQuizHtml(quizSession.topic || quizSession.weekName || 'הנושא של הסניף') + '</strong><span>' + escapeQuizHtml(quizSession.weekName || '') + '</span></button>';
        setTopic(quizSession.weekId);
        document.getElementById('track').disabled = true;
        document.getElementById('topic').disabled = true;
        document.querySelectorAll('[data-track], [data-topic]').forEach(function (card) { card.disabled = true; });
        if (quizSession.branch) document.getElementById('branch').value = quizSession.branch;
        const note = document.getElementById('quiz-session-note');
        note.hidden = false;
        note.textContent = 'חידון ייעודי לסניף ' + quizSession.branch + ' · ' + quizSession.track + ' · ' + (quizSession.weekName || '');
        quizCatalog.shuffle = !!quizSession.shuffle;
        return;
    }
    if (quizCatalog.quizOpen === false) {
        window.location.href = 'quiz-unavailable.html';
        return;
    }
    if ((!quizCatalog.weeks || !quizCatalog.weeks.length) && quizCatalog.quizOpen !== true) {
        window.location.href = 'quiz-unavailable.html';
        return;
    }
    document.getElementById('track-cards').addEventListener('click', function (event) {
        const card = event.target.closest('[data-track]');
        if (card) setTrack(card.getAttribute('data-track'));
    });
    document.getElementById('topic-cards').addEventListener('click', function (event) {
        const card = event.target.closest('[data-topic]');
        if (card) setTopic(card.getAttribute('data-topic'));
    });
    fillTopicOptions();
}

document.addEventListener('DOMContentLoaded', async () => {
    initDarkMode();

    // וידוא שהטופס מוצג והשעשועון מוסתר בתחילת הטעינה
    const registrationForm = document.getElementById('registration-form');
    const quizSection = document.getElementById('quiz-section');
    
    registrationForm.style.display = 'block';
    registrationForm.classList.remove('hidden');
    quizSection.style.display = 'none';
    quizSection.classList.add('hidden');

    await loadQuizCopy();

    // טיפול בהודעה לפני השעשועון
    if (quizCopy.openingShow) {
        const announcement = document.getElementById('quiz-announcement');
        announcement.hidden = false;
        const closeBtn = document.querySelector('.close-announcement');
        const startQuizBtn = document.querySelector('.start-quiz-btn');
        const announcementText = document.getElementById('announcement-text');
        
        // עדכון תוכן ההודעה מהקונפיגורציה
        if (quizCopy.openingText && announcementText) {
            announcementText.style.whiteSpace = 'pre-line';
            announcementText.textContent = quizCopy.openingText;
        }
        
        // סגירת ההודעה והתחלת השעשועון
        function closeAnnouncement() {
            announcement.style.opacity = '0';
            setTimeout(() => {
                announcement.style.display = 'none';
            }, 300);
        }
        
        closeBtn.addEventListener('click', closeAnnouncement);
        startQuizBtn.addEventListener('click', closeAnnouncement);
    } else {
        // אם לא צריך להציג הודעה, הסתר אותה
        document.getElementById('quiz-announcement').style.display = 'none';
    }

    // נעילת כפתור התחלת השעשועון
    const submitButton = document.querySelector('#userDetailsForm button[type="submit"]');
    submitButton.disabled = true;
    submitButton.classList.add('loading-button');
    submitButton.innerHTML = '<div class="spinner"></div>אנא המתן...';

    // בדיקת חיבור ראשונית
    const isConnected = await testAppScriptConnection();
    if (!isConnected) return;

    try {
        // התחלת טעינת נתונים ברקע
        const preloadPromise = preloadData();

        // טיפול בזכירת פרטי המשתמש
        const userDetails = JSON.parse(localStorage.getItem('userDetails') || '{}');
        if (userDetails.userName) {
            document.getElementById('userName').value = userDetails.userName;
            document.getElementById('branch').value = userDetails.branch;
            document.getElementById('phone').value = userDetails.phone;
            document.getElementById('rememberMe').checked = true;
        }

        // המתנה לסיום טעינת הנתונים
        await preloadPromise;
        await loadQuizChoices();
        
        // שחרור כפתור התחלת השעשועון
        submitButton.disabled = false;
        submitButton.classList.remove('loading-button');
        submitButton.innerHTML = 'להתחיל את החידון';

            // עדכון רשימת הסניפים בממשק
    if (cache.branches) {
        console.log('Branches loaded:', cache.branches.length);
        updateBranchList(cache.branches);
    } else {
        console.log('No branches loaded');
    }

    } catch (error) {
        console.error('שגיאה באתחול:', error);
        submitButton.disabled = true;
        submitButton.innerHTML = 'אירעה שגיאה';
        showModal({
            title: 'שגיאה',
            message: 'אירעה שגיאה בטעינת הנתונים. אנא רענן את הדף.',
            icon: 'error'
        });
    }

    // הוספת מאזיני אירועים
    initializeEventListeners();
});

// הוספת סגנונות לדיאלוגים המותאמים אישית
const customDialogStyles = `
<style id="custom-dialog-styles">
    .custom-dialog {
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background-color: rgba(0, 0, 0, 0.7);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 9999;
    }
    
    .dialog-content {
        background-color: white;
        border-radius: 8px;
        padding: 30px;
        max-width: 90%;
        width: 500px;
        text-align: center;
        box-shadow: 0 5px 15px rgba(0, 0, 0, 0.3);
    }
    
    .dialog-header {
        margin-bottom: 20px;
    }
    
    .warning-icon {
        font-size: 50px;
        color: #FFC107;
        margin-bottom: 10px;
    }
    
    .dialog-content h2 {
        color: #333;
        margin: 0 0 10px 0;
        font-size: 22px;
    }
    
    .dialog-content p {
        color: #666;
        margin-bottom: 25px;
        line-height: 1.6;
        font-size: 16px;
    }
    
    .dialog-buttons {
        display: flex;
        justify-content: center;
        gap: 15px;
    }
    
    .primary-button {
        background-color: #1abc9c;
        color: white;
        border: none;
        padding: 10px 20px;
        border-radius: 4px;
        font-size: 16px;
        cursor: pointer;
        transition: background-color 0.3s;
    }
    
    .secondary-button {
        background-color: #f1f1f1;
        color: #333;
        border: none;
        padding: 10px 20px;
        border-radius: 4px;
        font-size: 16px;
        cursor: pointer;
        transition: background-color 0.3s;
    }
    
    .primary-button:hover {
        background-color: #16a085;
    }
    
    .secondary-button:hover {
        background-color: #e0e0e0;
    }
</style>
`;

// הוספת הסגנונות לדף
document.head.insertAdjacentHTML('beforeend', customDialogStyles); 