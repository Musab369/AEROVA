🌤️ AEROVA

Weather insights. Beautifully delivered.

AEROVA is a modern, responsive weather platform that brings real-time weather information, forecasts, and air quality insights together in a clean and intuitive interface.

🔗 Live Website: "Visit AEROVA" https://aerova.buildwithmusab.site/

---

✨ About AEROVA

AEROVA is built to make checking the weather a better experience. It combines useful weather information with a modern interface, helping users stay informed about current conditions and upcoming weather.

Whether you're checking the temperature, exploring forecasts, or monitoring air quality, AEROVA brings essential weather insights into one place.

🚀 Features

- 🌡️ Live Weather Updates — Current temperature and weather conditions.
- 🌦️ Weather Forecasts — Explore upcoming weather conditions.
- 🌫️ Air Quality Information — Access air pollution data.
- 📍 Location Detection — Get weather information for your current location.
- 🔍 City Search — Find weather information for different locations.
- 📱 Responsive Interface — Designed for mobile and desktop screens.
- ⚡ Dynamic API Integration — Fetch weather information from OpenWeather.

🖥️ Preview

Explore the live version:

👉 "AEROVA — Live Website" https://aerova.buildwithmusab.site/

🛠️ Built With

Technology| Usage
HTML5| Structure
CSS3| Design and styling
JavaScript| Functionality
OpenWeather API| Weather and city geocoding
India API / CPCB| Station AQI and pollutant sub-indices
Open-Meteo CAMS| Global model-based AQI and pollutant concentrations
OpenAQ v3| International monitoring station observations (optional API key)
Leaflet / OpenStreetMap| Worldwide interactive map
Vercel| Deployment and backend hosting

⚙️ How It Works

AEROVA uses OpenWeather for weather and city geocoding. Air quality comes from CPCB monitoring stations through the public India API endpoint `https://api.dharun.dev/v1/air-quality`. The station feed reports AQI and pollutant sub-indices, not pollutant concentrations.

The frontend communicates with backend serverless functions. The OpenWeather API key is kept in an environment variable; India station requests are proxied through `api/airquality.js`. Global requests use `api/global-airquality.js`, which uses Open-Meteo CAMS and, when configured, nearby OpenAQ v3 stations. The map distinguishes monitoring observations from model estimates.

📂 Project Structure

AEROVA/
├── api/
│   ├── airquality.js
│   ├── global-airquality.js
│   └── weather.js
├── css/
├── js/
├── index.html
├── .gitignore
└── README.md

💻 Run Locally

1. Clone the repository

git clone https://github.com/Musab369/AEROVA.git

2. Enter the project directory

cd AEROVA

3. Install Vercel CLI

npm install -g vercel

4. Configure the weather API environment variable

Create a ".env.local" file:

OPENWEATHER_API_KEY=your_api_key

Optional OpenAQ v3 station access:

OPENAQ_API_KEY=your_openaq_key

5. Start the development server

vercel dev

Open the local URL provided by Vercel.

🔐 Security

- The OpenWeather API key is stored in an environment variable.
- Sensitive configuration files are excluded through ".gitignore".
- The frontend does not need direct access to the private API key.
- The optional OpenAQ key is read only by the serverless endpoint. Without it, global locations use Open-Meteo model data.

Never commit your API key or ".env.local" file to GitHub.

☁️ Deployment

AEROVA is deployed using Vercel.

The project is connected to GitHub for source-code management and deployment.

🔮 Future Roadmap

- Interactive weather maps
- Weather alerts and notifications
- Historical weather insights
- Advanced weather analytics
- More personalized weather experiences

👨‍💻 Developed By

Musab Abdullah

Designed & Developed with passion.

---

⭐ Support

If you like AEROVA, consider giving this repository a star on GitHub.

AEROVA — Weather insights. Beautifully delivered. 🌤️
