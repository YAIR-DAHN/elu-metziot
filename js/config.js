const CONFIG = {
    api: {
        url: 'https://script.google.com/macros/s/AKfycbyzeZgKzcp5wZQE3c4TqHp85cN_s7fLR4IynZcxQIwUYbOe51JnGAKkVLqdUXbmod-hPw/exec',
        cacheUrl: 'https://elu-metziot-cache.yairdahn.workers.dev/read'
    },

    quiz: {
        isAvailable: true,
        nextQuizDate: '',
        hebrewDate: '',
        displayDate: '',
        showAnnouncement: false,
        announcementText:
            'ברוכים הבאים לחידון השבועי של אלו מציאות!\nשאלות קצרות מתוך הסוגיה של השבוע.\nבהצלחה!',
        sounds: {
            good: 'assets/sound/good.mp3',
            next: 'assets/sound/next.mp3',
            applause: 'assets/sound/applause.mp3',
            background: 'assets/sound/correctAns.mp3',
            backgroundVolume: 0.14,
            sfxVolume: 0.75
        }
    },

    general: {
        projectName: 'אלו מציאות',
        organizationName: 'אור ישראלי'
    }
};

Object.freeze(CONFIG);

if (typeof module !== 'undefined' && module.exports) {
    module.exports = CONFIG;
}
